import asyncio
import json
import logging

import asyncpg

from .common.config import POLL_INTERVAL_SECONDS
from .common.db import get_pool

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("orchestrator")


# Agents only ever *propose*; a human in the hospital approves or rejects. The orchestrator
# never finalizes a transaction. It does two things besides recording health:
#  1. offers surplus that no hospital needs as a donation proposal (pending the giver's approval)
#  2. withdraws its own still-pending donation proposals once some hospital is short of that
#     category again, so the stock can be matched to the hospital that needs it instead.


async def _withdraw_superseded_donations(pool: asyncpg.Pool) -> int:
    async with pool.acquire() as conn:
        rows = await conn.fetch(
            """UPDATE transactions
               SET status = 'withdrawn', updated_at = now(),
                   notes = COALESCE(notes || ' | ', '') || 'withdrawn: a hospital is now short of this category'
               WHERE status = 'pending_approval'
                 AND to_hospital IS NULL
                 AND category IN (SELECT category FROM hospital_asset_status WHERE status = 'deficit')
               RETURNING id"""
        )
    return len(rows)


async def _propose_surplus_donations(pool: asyncpg.Pool) -> int:
    async with pool.acquire() as conn:
        rows = await conn.fetch(
            """SELECT s.hospital_id, s.item_description, s.category, s.unit,
                      s.quantity - COALESCE(s.par_level, 0) - COALESCE((
                          SELECT SUM(t.quantity) FROM transactions t
                          WHERE t.from_hospital = s.hospital_id AND t.category = s.category
                            AND t.status IN ('pending_approval', 'approved', 'settled', 'donated')
                      ), 0) AS spare
               FROM hospital_asset_status s
               WHERE s.status = 'surplus'
                 -- nobody is short of this category: hospital-to-hospital matching comes first
                 AND NOT EXISTS (SELECT 1 FROM hospital_asset_status d
                                 WHERE d.status = 'deficit' AND d.category = s.category)"""
        )
        proposed = 0
        for r in rows:
            if r["spare"] is None or r["spare"] <= 0:
                continue
            await conn.execute(
                """INSERT INTO transactions
                       (from_hospital, to_hospital, item_description, category, quantity, status, notes)
                   VALUES ($1, NULL, $2, $3, $4, 'pending_approval',
                           'donation proposal: surplus no hospital currently needs')""",
                r["hospital_id"],
                r["item_description"],
                r["category"],
                r["spare"],
            )
            proposed += 1
    return proposed


async def _record_health_snapshot(pool: asyncpg.Pool) -> dict:
    async with pool.acquire() as conn:
        status_counts = await conn.fetch("SELECT status, count(*) FROM transactions GROUP BY status")
        deficit_count = await conn.fetchval(
            "SELECT count(*) FROM hospital_asset_status WHERE status = 'deficit'"
        )
        surplus_count = await conn.fetchval(
            "SELECT count(*) FROM hospital_asset_status WHERE status = 'surplus'"
        )
        snapshot = {
            "transactions_by_status": {r["status"]: r["count"] for r in status_counts},
            "open_deficits": deficit_count,
            "open_surplus": surplus_count,
        }
        await conn.execute("INSERT INTO pipeline_health (snapshot) VALUES ($1)", json.dumps(snapshot))
    return snapshot


async def main_loop() -> None:
    pool = await get_pool()
    while True:
        try:
            withdrawn = await _withdraw_superseded_donations(pool)
            proposed = await _propose_surplus_donations(pool)
            snapshot = await _record_health_snapshot(pool)
            logger.info(
                "Watchdog cycle: %d donation proposal(s) made, %d withdrawn, health=%s",
                proposed,
                withdrawn,
                snapshot,
            )
        except Exception:
            logger.exception("Watchdog cycle failed, will retry next interval")

        await asyncio.sleep(POLL_INTERVAL_SECONDS)


if __name__ == "__main__":
    asyncio.run(main_loop())
