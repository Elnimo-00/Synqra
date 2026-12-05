import os

import asyncpg

DATABASE_URL = os.environ["CENTRAL_DATABASE_URL"]

_pool: asyncpg.Pool | None = None

# Kept in sync by hand with agents-service/app/common/db.py -- both services run
# idempotent CREATE TABLE IF NOT EXISTS against the same central database, so
# whichever starts first creates the schema.
SCHEMA = """
CREATE TABLE IF NOT EXISTS demand_signals (
    id SERIAL PRIMARY KEY,
    category TEXT NOT NULL,
    region TEXT,
    demand_multiplier NUMERIC NOT NULL DEFAULT 1.0,
    source TEXT,
    detected_at TIMESTAMPTZ DEFAULT now(),
    active BOOLEAN DEFAULT true
);

CREATE TABLE IF NOT EXISTS hospital_asset_status (
    id SERIAL PRIMARY KEY,
    hospital_id TEXT NOT NULL,
    item_description TEXT NOT NULL,
    category TEXT,
    quantity NUMERIC,
    unit TEXT,
    par_level NUMERIC,
    status TEXT NOT NULL,
    as_of TIMESTAMPTZ DEFAULT now(),
    UNIQUE (hospital_id, item_description)
);

CREATE TABLE IF NOT EXISTS transactions (
    id SERIAL PRIMARY KEY,
    from_hospital TEXT,
    to_hospital TEXT,
    item_description TEXT NOT NULL,
    category TEXT,
    quantity NUMERIC,
    status TEXT NOT NULL DEFAULT 'proposed',
    approved_by_from BOOLEAN NOT NULL DEFAULT false,
    approved_by_to BOOLEAN NOT NULL DEFAULT false,
    created_at TIMESTAMPTZ DEFAULT now(),
    updated_at TIMESTAMPTZ DEFAULT now(),
    notes TEXT
);

CREATE TABLE IF NOT EXISTS pipeline_health (
    id SERIAL PRIMARY KEY,
    snapshot JSONB NOT NULL,
    recorded_at TIMESTAMPTZ DEFAULT now()
);
"""


async def get_pool() -> asyncpg.Pool:
    global _pool
    if _pool is None:
        _pool = await asyncpg.create_pool(DATABASE_URL)
        async with _pool.acquire() as conn:
            await conn.execute(SCHEMA)
    return _pool
