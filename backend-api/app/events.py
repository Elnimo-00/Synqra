"""Agent activity feed: every agent action becomes one human-readable message in agent_events.

The frontend reads it like a queue (GET /api/v1/agent-events?after_id=N, polled -- the contract has
no WebSockets). hospital_id NULL = network-wide (e.g. an outbreak alert), otherwise only that
hospital (and admin) sees it. Writing an event must never break the agent action itself.
"""

import json
import logging

log = logging.getLogger("events")

AGENTS = ("scout", "watcher", "advisor", "admin")


async def record(db, agent: str, kind: str, message: str, *, hospital_id: str | None = None,
                 item_id: int | None = None, data: dict | None = None) -> None:
    """db: a pool or a connection (asyncpg both expose .execute)."""
    try:
        await db.execute(
            """INSERT INTO agent_events (agent, kind, hospital_id, item_id, message, data)
               VALUES ($1, $2, $3, $4, $5, $6::jsonb)""",
            agent, kind, hospital_id, item_id, message[:1000], json.dumps(data or {}, default=str),
        )
    except Exception as e:  # noqa: BLE001
        log.warning("could not record %s/%s event: %r", agent, kind, e)
