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


def _require_party(tx, hospital_id: str) -> None:
    if hospital_id not in (tx["from_hospital"], tx["to_hospital"]):
        raise HTTPException(403, "Not a party to this transaction")


@router.post("/transactions/{transaction_id}/approve")
async def approve_transaction(
    transaction_id: int, current: CurrentUser = Depends(require_hospital)
) -> dict:
    pool = await get_pool()
    async with pool.acquire() as conn:
        tx = await _get_transaction(conn, transaction_id)
        _require_party(tx, current.hospital_id)
        is_from = current.hospital_id == tx["from_hospital"]
        # Donation proposal (no receiving hospital): the giver's approval alone completes it.
        # Refuse it if some hospital became short of this category since it was proposed --
        # the orchestrator is about to withdraw it so that hospital can be matched instead.
        if tx["to_hospital"] is None and await conn.fetchval(
            """SELECT 1 FROM hospital_asset_status
               WHERE status = 'deficit' AND category = $1 LIMIT 1""",
            tx["category"],
        ):
            raise HTTPException(409, "A hospital now needs this category; donation no longer offered")
        # Single atomic UPDATE, not read-then-write: if both hospitals approve at the
        # same moment, each only ORs in its own flag, so neither overwrites the other.
        # In Postgres, SET expressions see the row's pre-update values, so the CASE
        # applies the same OR logic to decide whether this approval completes the pair.
        # Only moves to settled once BOTH the giving and receiving hospital have signed
        # off. Only pending transactions can be approved: settled/rejected/donated are final.
        row = await conn.fetchrow(
            """UPDATE transactions
               SET approved_by_from = approved_by_from OR $1,
                   approved_by_to   = approved_by_to OR NOT $1,
                   status = CASE
                       WHEN to_hospital IS NULL AND (approved_by_from OR $1) THEN 'donated'
                       WHEN (approved_by_from OR $1) AND (approved_by_to OR NOT $1) THEN 'settled'
                       ELSE status END,
                   updated_at = now()
               WHERE id = $2 AND status = 'pending_approval'
               RETURNING *""",
            is_from,
            transaction_id,
        )
    if row is None:
        raise HTTPException(409, f"Transaction is {tx['status']}, no longer awaiting approval")
    return dict(row)


@router.post("/transactions/{transaction_id}/reject")
async def reject_transaction(
    transaction_id: int, current: CurrentUser = Depends(require_hospital)
) -> dict:
    pool = await get_pool()
    async with pool.acquire() as conn:
        tx = await _get_transaction(conn, transaction_id)
        _require_party(tx, current.hospital_id)
        row = await conn.fetchrow(
            """UPDATE transactions SET status = 'rejected', updated_at = now()
               WHERE id = $1 AND status = 'pending_approval' RETURNING *""",
            transaction_id,
        )
    if row is None:
        raise HTTPException(409, f"Transaction is {tx['status']}, no longer awaiting approval")
    return dict(row)
