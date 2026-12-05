"""Shortage watcher agent: `python -m app.watcher`.

Runs from the backend-api image as its own Deployment. Every WATCH_INTERVAL_SECONDS it compares
each hospital's stock with its par level and keeps the `suggestions` table in step:

- short = par - stock - (quantity already asked for in the hospital's OPEN requests)
- short > 0, nothing pending       -> draft a PENDING suggestion for `short` units
- short > 0, pending exists        -> refresh its numbers if they moved
- short <= 0, pending exists       -> RESOLVED (restocked, or a request now covers it)
- a DISMISSED suggestion at the same stock level suppresses a new one: no nagging until stock changes

It never creates requests, moves stock or accepts anything -- a person confirms or dismisses via the
API. Pure SQL arithmetic; no LLM, no external calls. Targets are raised while an outbreak signal
(demand_signals, written by the scout or an admin) is live for the item.
"""

import asyncio
import logging
import os

from .db import get_pool
from .events import record

log = logging.getLogger("watcher")
INTERVAL = float(os.environ.get("WATCH_INTERVAL_SECONDS", "30"))

_STATE = """
WITH sig AS (  -- strongest live outbreak signal per item (scout or manual)
    SELECT DISTINCT ON (item_id) item_id, multiplier, summary
    FROM demand_signals WHERE active AND expires_at > now()
    ORDER BY item_id, multiplier DESC, created_at DESC
)
SELECT p.hospital_id, p.item_id, i.name AS item_name, i.unit,
       p.par_quantity AS base_par,
       CEIL(p.par_quantity * COALESCE(sig.multiplier, 1))::int AS par_quantity,
       sig.multiplier, sig.summary AS signal_summary,
       COALESCE(inv.quantity_available, 0) AS qty,
       COALESCE((SELECT sum(r.quantity) FROM requests r
                 WHERE r.requesting_hospital_id = p.hospital_id AND r.item_id = p.item_id
                   AND r.status = 'OPEN'), 0)::int AS open_qty,
       s.id AS pending_id, s.suggested_quantity AS pending_qty,
       (SELECT d.quantity_available FROM suggestions d
         WHERE d.hospital_id = p.hospital_id AND d.item_id = p.item_id AND d.status = 'DISMISSED'
         ORDER BY d.updated_at DESC LIMIT 1) AS dismissed_at_qty
FROM par_levels p
JOIN items i ON i.id = p.item_id AND i.active
LEFT JOIN sig ON sig.item_id = p.item_id
LEFT JOIN inventory inv ON inv.hospital_id = p.hospital_id AND inv.item_id = p.item_id
LEFT JOIN suggestions s ON s.hospital_id = p.hospital_id AND s.item_id = p.item_id AND s.status = 'PENDING'
"""


def _reason(r, short: int) -> str:
    text = f"{r['item_name']}: {r['qty']} {r['unit']} in stock, target {r['par_quantity']}"
    if r["multiplier"]:
        text += f" (raised x{float(r['multiplier']):g} from {r['base_par']}: {r['signal_summary']})"
    if r["open_qty"]:
        text += f", {r['open_qty']} already requested"
    return f"{text}. Suggest requesting {short} {r['unit']}."


async def cycle(pool) -> dict:
    counts = {"created": 0, "updated": 0, "resolved": 0}
    async with pool.acquire() as conn:
        for r in await conn.fetch(_STATE):
            short = r["par_quantity"] - r["qty"] - r["open_qty"]
            if short > 0 and r["pending_id"] is None:
                if r["dismissed_at_qty"] == r["qty"]:
                    continue  # dismissed at this exact stock level; wait for stock to change
                status = await conn.execute(
                    """INSERT INTO suggestions (hospital_id, item_id, quantity_available, par_quantity,
                           open_request_quantity, suggested_quantity, reason)
                       VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING""",
                    r["hospital_id"], r["item_id"], r["qty"], r["par_quantity"], r["open_qty"],
                    short, _reason(r, short),
                )
                if status.endswith(" 1"):
                    counts["created"] += 1
                    await record(conn, "watcher", "suggestion_created",
                                 f"New suggestion: {_reason(r, short)}",
                                 hospital_id=r["hospital_id"], item_id=r["item_id"],
                                 data={"suggested_quantity": short, "stock": r["qty"], "target": r["par_quantity"]})
            elif short > 0 and r["pending_qty"] != short:
                await conn.execute(
                    """UPDATE suggestions SET quantity_available = $2, par_quantity = $3,
                           open_request_quantity = $4, suggested_quantity = $5, reason = $6, updated_at = now()
                       WHERE id = $1 AND status = 'PENDING'""",
                    r["pending_id"], r["qty"], r["par_quantity"], r["open_qty"], short, _reason(r, short),
                )
                counts["updated"] += 1
            elif short <= 0 and r["pending_id"] is not None:
                await conn.execute(
                    "UPDATE suggestions SET status = 'RESOLVED', updated_at = now() WHERE id = $1 AND status = 'PENDING'",
                    r["pending_id"],
                )
                counts["resolved"] += 1
                await record(conn, "watcher", "suggestion_resolved",
                             f"{r['item_name']} is back at target ({r['qty']} {r['unit']} in stock, "
                             f"{r['open_qty']} requested, target {r['par_quantity']}); suggestion closed.",
                             hospital_id=r["hospital_id"], item_id=r["item_id"])
    return counts


async def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(message)s")
    pool = await get_pool()
    log.info("shortage watcher started, every %ss", INTERVAL)
    while True:
        try:
            counts = await cycle(pool)
            if any(counts.values()):
                log.info("cycle: %s", counts)
        except Exception:  # noqa: BLE001 -- one bad cycle must not kill the loop
            log.exception("cycle failed")
        await asyncio.sleep(INTERVAL)


if __name__ == "__main__":
    asyncio.run(main())
