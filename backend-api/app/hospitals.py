from fastapi import APIRouter, Depends, File, HTTPException, UploadFile

from .auth import CurrentUser, require_hospital
from .config import hospital_by_id
from .db import get_pool
from .rag_client import ingest_file, list_assets

router = APIRouter(prefix="/hospitals/me", tags=["hospital"])


def _rag_url(current: CurrentUser) -> str:
    hospital = hospital_by_id(current.hospital_id)
    if hospital is None:
        raise HTTPException(status_code=500, detail="Hospital not found in config")
    return hospital["rag_url"]


@router.post("/assets/upload")
async def upload_asset_file(
    file: UploadFile = File(...), current: CurrentUser = Depends(require_hospital)
) -> dict:
    content = await file.read()
    if not content:
        raise HTTPException(400, "Empty file")
    return await ingest_file(_rag_url(current), file.filename, content)


@router.get("/assets")
async def my_assets(current: CurrentUser = Depends(require_hospital)) -> list[dict]:
    return await list_assets(_rag_url(current))


@router.get("/status")
async def my_status(current: CurrentUser = Depends(require_hospital)) -> list[dict]:
    pool = await get_pool()
    async with pool.acquire() as conn:
        rows = await conn.fetch(
            """SELECT item_description, category, quantity, unit, par_level, status, as_of
               FROM hospital_asset_status WHERE hospital_id = $1 ORDER BY as_of DESC""",
            current.hospital_id,
        )
    return [dict(r) for r in rows]


@router.get("/transactions")
async def my_transactions(current: CurrentUser = Depends(require_hospital)) -> list[dict]:
    pool = await get_pool()
    async with pool.acquire() as conn:
        rows = await conn.fetch(
            """SELECT * FROM transactions
               WHERE from_hospital = $1 OR to_hospital = $1
               ORDER BY created_at DESC""",
            current.hospital_id,
        )
    return [dict(r) for r in rows]


async def _get_transaction(conn, transaction_id: int) -> dict:
    row = await conn.fetchrow("SELECT * FROM transactions WHERE id = $1", transaction_id)
    if row is None:
        raise HTTPException(404, "Transaction not found")
    return dict(row)


@router.post("/transactions/{transaction_id}/approve")
async def approve_transaction(
    transaction_id: int, current: CurrentUser = Depends(require_hospital)
) -> dict:
    pool = await get_pool()
    async with pool.acquire() as conn:
        tx = await _get_transaction(conn, transaction_id)
        if current.hospital_id not in (tx["from_hospital"], tx["to_hospital"]):
            raise HTTPException(403, "Not a party to this transaction")

        is_from = current.hospital_id == tx["from_hospital"]
        approved_by_from = True if is_from else tx["approved_by_from"]
        approved_by_to = tx["approved_by_to"] if is_from else True
        # Only moves to settled once BOTH the giving and receiving hospital have signed off.
        new_status = "settled" if approved_by_from and approved_by_to else tx["status"]

        row = await conn.fetchrow(
            """UPDATE transactions
               SET approved_by_from = $1, approved_by_to = $2, status = $3, updated_at = now()
               WHERE id = $4 RETURNING *""",
            approved_by_from,
            approved_by_to,
            new_status,
            transaction_id,
        )
    return dict(row)


@router.post("/transactions/{transaction_id}/reject")
async def reject_transaction(
    transaction_id: int, current: CurrentUser = Depends(require_hospital)
) -> dict:
    pool = await get_pool()
    async with pool.acquire() as conn:
        tx = await _get_transaction(conn, transaction_id)
        if current.hospital_id not in (tx["from_hospital"], tx["to_hospital"]):
            raise HTTPException(403, "Not a party to this transaction")
        row = await conn.fetchrow(
            """UPDATE transactions SET status = 'rejected', updated_at = now()
               WHERE id = $1 RETURNING *""",
            transaction_id,
        )
    return dict(row)
