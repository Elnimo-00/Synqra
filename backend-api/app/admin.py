import json

from fastapi import APIRouter, Depends
from pydantic import BaseModel

from .auth import CurrentUser, require_admin
from .config import load_hospitals
from .db import get_pool

router = APIRouter(prefix="/admin", tags=["admin"])


@router.get("/hospitals")
async def list_hospitals(current: CurrentUser = Depends(require_admin)) -> list[dict]:
    return load_hospitals()


@router.get("/overview")
async def overview(current: CurrentUser = Depends(require_admin)) -> dict:
    pool = await get_pool()
    async with pool.acquire() as conn:
        statuses = await conn.fetch(
            "SELECT * FROM hospital_asset_status ORDER BY hospital_id, category"
        )
        transactions = await conn.fetch("SELECT * FROM transactions ORDER BY created_at DESC")
        health = await conn.fetchrow(
            "SELECT snapshot, recorded_at FROM pipeline_health ORDER BY recorded_at DESC LIMIT 1"
        )

    health_dict = None
    if health:
        health_dict = dict(health)
        health_dict["snapshot"] = json.loads(health_dict["snapshot"])

    return {
        "asset_status": [dict(r) for r in statuses],
        "transactions": [dict(r) for r in transactions],
        "pipeline_health": health_dict,
    }


class SimulateOutbreakRequest(BaseModel):
    category: str
    region: str = "national"
    demand_multiplier: float
    source: str = "manual override"


@router.post("/simulate-outbreak")
async def simulate_outbreak(
    req: SimulateOutbreakRequest, current: CurrentUser = Depends(require_admin)
) -> dict:
    pool = await get_pool()
    async with pool.acquire() as conn:
        row = await conn.fetchrow(
            """INSERT INTO demand_signals (category, region, demand_multiplier, source)
               VALUES ($1, $2, $3, $4) RETURNING *""",
            req.category,
            req.region,
            req.demand_multiplier,
            req.source,
        )
    return dict(row)


class EndOutbreakRequest(BaseModel):
    category: str | None = None  # omit to end every active signal


@router.post("/end-outbreak")
async def end_outbreak(
    req: EndOutbreakRequest, current: CurrentUser = Depends(require_admin)
) -> dict:
    # The off half of the simulation toggle. Deactivating the signal is enough: the
    # Analysis agent recomputes par levels from active signals every cycle, so statuses
    # return to baseline on its next pass. Transactions already proposed are left alone.
    pool = await get_pool()
    async with pool.acquire() as conn:
        rows = await conn.fetch(
            """UPDATE demand_signals SET active = false
               WHERE active = true AND ($1::text IS NULL OR category = $1)
               RETURNING id""",
            req.category,
        )
    return {"deactivated": len(rows)}


@router.get("/signals")
async def active_signals(current: CurrentUser = Depends(require_admin)) -> list[dict]:
    pool = await get_pool()
    async with pool.acquire() as conn:
        rows = await conn.fetch(
            "SELECT * FROM demand_signals WHERE active = true ORDER BY detected_at DESC"
        )
    return [dict(r) for r in rows]
