import asyncio
import json
import logging

import asyncpg

from .common.config import APPROVAL_TIMEOUT_SECONDS, DEFICIT_TIMEOUT_SECONDS, POLL_INTERVAL_SECONDS
from .common.db import get_pool

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("orchestrator")


async def _expire_stale_approvals(pool: asyncpg.Pool) -> int:
    async with pool.acquire() as conn:
        rows = await conn.fetch(
            """UPDATE transactions
               SET status = 'donated', updated_at = now(),
                   notes = COALESCE(notes, '') || ' | expired past approval timeout, routed to donation'
               WHERE status = 'pending_approval'
                 AND updated_at < now() - ($1 || ' seconds')::interval
               RETURNING id""",
            str(APPROVAL_TIMEOUT_SECONDS),
        )
    return len(rows)


async def _route_stale_deficits_to_donation(pool: asyncpg.Pool) -> int:
    async with pool.acquire() as conn:
        rows = await conn.fetch(
            """SELECT hospital_id, item_description, category, quantity FROM hospital_asset_status
               WHERE status = 'deficit'
                 AND as_of < now() - ($1 || ' seconds')::interval
                 AND NOT EXISTS (
                     SELECT 1 FROM transactions t
                     WHERE t.to_hospital = hospital_asset_status.hospital_id
                       AND t.item_description = hospital_asset_status.item_description
                 )""",
            str(DEFICIT_TIMEOUT_SECONDS),
        )
        for r in rows:
            await conn.execute(
                """INSERT INTO transactions
                       (from_hospital, to_hospital, item_description, category, quantity, status, notes)
                   VALUES (NULL, $1, $2, $3, $4, 'donated', 'no match found before timeout')""",
                r["hospital_id"],
                r["item_description"],
                r["category"],
                r["quantity"],
            )
    return len(rows)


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
            expired = await _expire_stale_approvals(pool)
            donated = await _route_stale_deficits_to_donation(pool)
            snapshot = await _record_health_snapshot(pool)
            logger.info(
                "Watchdog cycle: %d approval(s) expired, %d deficit(s) routed to donation, health=%s",
                expired,
                donated,
                snapshot,
            )
        except Exception:
            logger.exception("Watchdog cycle failed, will retry next interval")

        await asyncio.sleep(POLL_INTERVAL_SECONDS)


if __name__ == "__main__":
    asyncio.run(main_loop())
