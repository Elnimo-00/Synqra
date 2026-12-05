import asyncio
import logging
from decimal import Decimal

import asyncpg

from .common.config import POLL_INTERVAL_SECONDS, load_hospitals, load_par_levels
from .common.db import get_pool
from .common.rag_client import list_assets

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("analysis_agent")

DEFICIT_RATIO = 0.5
SURPLUS_RATIO = 1.5


async def _active_multiplier(pool: asyncpg.Pool, category: str) -> float:
    async with pool.acquire() as conn:
        row = await conn.fetchrow(
            """SELECT demand_multiplier FROM demand_signals
               WHERE category = $1 AND active = true
               ORDER BY detected_at DESC LIMIT 1""",
            category,
        )
    return float(row["demand_multiplier"]) if row else 1.0


def _classify(quantity: float, effective_par: float) -> str:
    if effective_par <= 0:
        return "ok"
    if quantity < DEFICIT_RATIO * effective_par:
        return "deficit"
    if quantity > SURPLUS_RATIO * effective_par:
        return "surplus"
    return "ok"


async def _analyze_hospital(pool: asyncpg.Pool, hospital: dict, par_levels: dict) -> int:
    assets = await list_assets(hospital["rag_url"])
    updated = 0
    for asset in assets:
        metadata = asset.get("metadata") or {}
        category = metadata.get("category")
        quantity = metadata.get("quantity")
        if category is None or quantity is None:
            continue
        try:
            quantity = float(quantity)
        except (TypeError, ValueError):
            continue

        par = par_levels.get(category)
        if par is None:
            continue

        multiplier = await _active_multiplier(pool, category)
        effective_par = par * multiplier
        status = _classify(quantity, effective_par)

        async with pool.acquire() as conn:
            await conn.execute(
                """INSERT INTO hospital_asset_status
                       (hospital_id, item_description, category, quantity, unit, par_level, status, as_of)
                   VALUES ($1, $2, $3, $4, $5, $6, $7, now())
                   ON CONFLICT (hospital_id, item_description)
                   DO UPDATE SET category = $3, quantity = $4, unit = $5,
                                 par_level = $6, status = $7, as_of = now()""",
                hospital["id"],
                asset.get("content", "")[:200],
                category,
                Decimal(str(quantity)),
                metadata.get("unit"),
                Decimal(str(effective_par)),
                status,
            )
        updated += 1
    return updated


async def main_loop() -> None:
    pool = await get_pool()
    hospitals = load_hospitals()
    par_levels = load_par_levels()

    while True:
        for hospital in hospitals:
            try:
                count = await _analyze_hospital(pool, hospital, par_levels)
                logger.info("Analyzed %s: %d item(s)", hospital["id"], count)
            except Exception:
                logger.exception("Analysis failed for %s, will retry next cycle", hospital["id"])

        await asyncio.sleep(POLL_INTERVAL_SECONDS)


if __name__ == "__main__":
    asyncio.run(main_loop())
