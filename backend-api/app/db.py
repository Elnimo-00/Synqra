import os

import asyncpg

DATABASE_URL = os.environ["CENTRAL_DATABASE_URL"]

_pool: asyncpg.Pool | None = None

# The MVP contract's six domain tables. Central Postgres is authoritative for quantities
# and statuses; the hospitals' pgvector databases only suggest which inventory matches.
SCHEMA = """
CREATE TABLE IF NOT EXISTS hospitals (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    address TEXT,
    latitude DOUBLE PRECISION NOT NULL,
    longitude DOUBLE PRECISION NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS users (
    id SERIAL PRIMARY KEY,
    hospital_id TEXT REFERENCES hospitals(id),
    username TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    name TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('requester', 'inventory_manager', 'admin')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (role = 'admin' OR hospital_id IS NOT NULL)
);

CREATE TABLE IF NOT EXISTS items (
    id SERIAL PRIMARY KEY,
    name TEXT NOT NULL,
    category TEXT NOT NULL,
    unit TEXT NOT NULL,
    active BOOLEAN NOT NULL DEFAULT true
);

CREATE TABLE IF NOT EXISTS inventory (
    id SERIAL PRIMARY KEY,
    hospital_id TEXT NOT NULL REFERENCES hospitals(id),
    item_id INTEGER NOT NULL REFERENCES items(id),
    quantity_available INTEGER NOT NULL DEFAULT 0 CHECK (quantity_available >= 0),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (hospital_id, item_id)
);
CREATE INDEX IF NOT EXISTS inventory_item_quantity_idx ON inventory (item_id, quantity_available);

CREATE TABLE IF NOT EXISTS requests (
    id SERIAL PRIMARY KEY,
    requesting_hospital_id TEXT NOT NULL REFERENCES hospitals(id),
    created_by INTEGER NOT NULL REFERENCES users(id),
    item_id INTEGER NOT NULL REFERENCES items(id),
    original_request_text TEXT,
    quantity INTEGER NOT NULL CHECK (quantity > 0),
    urgency TEXT NOT NULL DEFAULT 'NORMAL' CHECK (urgency IN ('NORMAL', 'SOS')),
    needed_by TIMESTAMPTZ,
    notes TEXT,
    status TEXT NOT NULL DEFAULT 'OPEN'
        CHECK (status IN ('OPEN', 'ACCEPTED', 'CANCELLED', 'COMPLETED')),
    accepted_by_hospital_id TEXT REFERENCES hospitals(id),
    accepted_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS requests_requesting_hospital_idx
    ON requests (requesting_hospital_id, created_at DESC);
CREATE INDEX IF NOT EXISTS requests_open_idx ON requests (status, urgency, needed_by);

CREATE TABLE IF NOT EXISTS request_targets (
    id SERIAL PRIMARY KEY,
    request_id INTEGER NOT NULL REFERENCES requests(id) ON DELETE CASCADE,
    target_hospital_id TEXT NOT NULL REFERENCES hospitals(id),
    inventory_id INTEGER NOT NULL REFERENCES inventory(id),
    distance_km DOUBLE PRECISION,
    available_at_match INTEGER NOT NULL,
    rag_score DOUBLE PRECISION,
    status TEXT NOT NULL DEFAULT 'PENDING'
        CHECK (status IN ('PENDING', 'ACCEPTED', 'REJECTED', 'CLOSED')),
    responded_by INTEGER REFERENCES users(id),
    responded_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (request_id, target_hospital_id)
);
CREATE INDEX IF NOT EXISTS request_targets_hospital_status_idx
    ON request_targets (target_hospital_id, status, created_at DESC);

-- Shortage watcher (app/watcher.py), an addition to the MVP contract. Target stock per
-- hospital+item; the watcher drafts a suggested request when stock falls below it.
-- Agents only suggest: a person confirms (-> a real request) or dismisses.
CREATE TABLE IF NOT EXISTS par_levels (
    hospital_id TEXT NOT NULL REFERENCES hospitals(id),
    item_id INTEGER NOT NULL REFERENCES items(id),
    par_quantity INTEGER NOT NULL CHECK (par_quantity >= 0),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (hospital_id, item_id)
);

CREATE TABLE IF NOT EXISTS suggestions (
    id SERIAL PRIMARY KEY,
    hospital_id TEXT NOT NULL REFERENCES hospitals(id),
    item_id INTEGER NOT NULL REFERENCES items(id),
    quantity_available INTEGER NOT NULL,     -- stock when last evaluated
    par_quantity INTEGER NOT NULL,
    open_request_quantity INTEGER NOT NULL DEFAULT 0,
    suggested_quantity INTEGER NOT NULL CHECK (suggested_quantity > 0),
    reason TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'PENDING'
        CHECK (status IN ('PENDING', 'CONFIRMED', 'DISMISSED', 'RESOLVED')),
    request_id INTEGER REFERENCES requests(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- Outbreak scout (app/scout.py) or an admin raises an item's par levels for a while:
-- effective par = par_quantity * the largest active, unexpired multiplier for that item.
CREATE TABLE IF NOT EXISTS demand_signals (
    id SERIAL PRIMARY KEY,
    item_id INTEGER NOT NULL REFERENCES items(id),
    multiplier NUMERIC(4,2) NOT NULL CHECK (multiplier > 1 AND multiplier <= 5),
    region TEXT,
    summary TEXT NOT NULL,
    sources JSONB NOT NULL DEFAULT '[]',
    origin TEXT NOT NULL CHECK (origin IN ('scout', 'manual')),
    active BOOLEAN NOT NULL DEFAULT true,
    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS demand_signals_live_idx ON demand_signals (item_id) WHERE active;

-- Agent activity feed (app/events.py): one human-readable message per agent action, read by the
-- frontend as a queue via GET /api/v1/agent-events?after_id=N. hospital_id NULL = network-wide.
CREATE TABLE IF NOT EXISTS agent_events (
    id BIGSERIAL PRIMARY KEY,
    agent TEXT NOT NULL CHECK (agent IN ('scout', 'watcher', 'advisor', 'admin')),
    kind TEXT NOT NULL,
    hospital_id TEXT REFERENCES hospitals(id),
    item_id INTEGER REFERENCES items(id),
    message TEXT NOT NULL,
    data JSONB NOT NULL DEFAULT '{}',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS agent_events_hospital_idx ON agent_events (hospital_id, id);

-- At most one live suggestion per hospital+item, even if two watchers race.
CREATE UNIQUE INDEX IF NOT EXISTS suggestions_one_pending
    ON suggestions (hospital_id, item_id) WHERE status = 'PENDING';
"""


async def get_pool() -> asyncpg.Pool:
    global _pool
    if _pool is None:
        pool = await asyncpg.create_pool(DATABASE_URL)
        async with pool.acquire() as conn:
            # Two replicas starting at once would race on CREATE/seed; serialize them.
            async with conn.transaction():
                await conn.execute("SELECT pg_advisory_xact_lock(4242)")
                await conn.execute(SCHEMA)
                from .seed import seed_if_empty, seed_par_levels

                await seed_if_empty(conn)
                # Separate and idempotent: databases seeded before par levels existed
                # (e.g. the live EKS one) get them on their next start.
                await seed_par_levels(conn)
        _pool = pool
    return _pool
