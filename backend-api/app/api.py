"""The /api/v1 routes from the MVP backend contract.

Every hospital-facing query is scoped by the JWT's hospital_id; frontend route protection
is not relied on.
"""

import csv
import re
import io
import json
import logging
from datetime import datetime
from typing import Literal

from fastapi import APIRouter, BackgroundTasks, Depends, File, HTTPException, Query, UploadFile
from pydantic import BaseModel, Field

from .auth import CurrentUser, get_current_user, require_role
from .db import get_pool
from .events import record
from .matching import match_request, sync_hospital_to_rag

log = logging.getLogger("api")
router = APIRouter(prefix="/api/v1")

# Requester routes also accept the inventory manager: one hospital login can run the whole
# hospital UI. Still scoped to the caller's own hospital, so the contract's "cannot view
# unrelated requests / respond as another hospital" rules hold.
requester = require_role("requester", "inventory_manager")
manager = require_role("inventory_manager")
requester_or_admin = require_role("requester", "inventory_manager", "admin")
admin = require_role("admin")


# ---------- catalog / hospitals ----------

@router.get("/items")
async def list_items(current: CurrentUser = Depends(get_current_user)) -> list[dict]:
    pool = await get_pool()
    rows = await pool.fetch("SELECT id, name, category, unit FROM items WHERE active ORDER BY category, name")
    return [dict(r) for r in rows]


@router.get("/hospitals")
async def list_hospitals(current: CurrentUser = Depends(get_current_user)) -> list[dict]:
    """Names and map coordinates only (no inventory) -- the map needs the viewer's own pin too."""
    pool = await get_pool()
    rows = await pool.fetch("SELECT id, name, address, latitude, longitude FROM hospitals ORDER BY id")
    return [dict(r) for r in rows]


# ---------- inventory (inventory manager) ----------

def _inventory_out(r) -> dict:
    return {
        "id": r["id"],
        "item": {"id": r["item_id"], "name": r["name"], "category": r["category"], "unit": r["unit"]},
        "quantity_available": r["quantity_available"],
        "updated_at": r["updated_at"],
    }


_INVENTORY_SELECT = """SELECT inv.id, inv.quantity_available, inv.updated_at,
       i.id AS item_id, i.name, i.category, i.unit
FROM inventory inv JOIN items i ON i.id = inv.item_id"""


@router.get("/inventory")
async def my_inventory(current: CurrentUser = Depends(manager)) -> list[dict]:
    pool = await get_pool()
    rows = await pool.fetch(
        f"{_INVENTORY_SELECT} WHERE inv.hospital_id = $1 ORDER BY i.category, i.name",
        current.hospital_id,
    )
    return [_inventory_out(r) for r in rows]


class InventoryPatch(BaseModel):
    quantity_available: int = Field(ge=0)


async def _resync(hospital_id: str) -> None:
    try:
        await sync_hospital_to_rag(await get_pool(), hospital_id)
    except Exception as e:  # noqa: BLE001 -- Postgres is authoritative; RAG catches up later
        log.warning("RAG re-sync after inventory change failed for %s: %r", hospital_id, e)


@router.patch("/inventory/{item_id}")
async def set_inventory(
    item_id: int, body: InventoryPatch, background: BackgroundTasks,
    current: CurrentUser = Depends(manager),
) -> dict:
    pool = await get_pool()
    if not await pool.fetchval("SELECT 1 FROM items WHERE id = $1 AND active", item_id):
        raise HTTPException(404, "Item not found")
    inv_id = await pool.fetchval(
        """INSERT INTO inventory (hospital_id, item_id, quantity_available) VALUES ($1, $2, $3)
           ON CONFLICT (hospital_id, item_id)
           DO UPDATE SET quantity_available = EXCLUDED.quantity_available, updated_at = now()
           RETURNING id""",
        current.hospital_id, item_id, body.quantity_available,
    )
    # A new row needs a RAG document to be matchable at all; done after the response.
    background.add_task(_resync, current.hospital_id)
    row = await pool.fetchrow(f"{_INVENTORY_SELECT} WHERE inv.id = $1", inv_id)
    return _inventory_out(row)


_NAME_COLS = ("item", "item_name", "name")
_ID_COLS = ("item_id",)
_QTY_COLS = ("quantity_available", "quantity", "qty")


def _col(row: dict, names: tuple[str, ...]) -> str | None:
    for n in names:
        v = row.get(n)
        if v is not None and str(v).strip():
            return str(v).strip()
    return None


_QTY_RE = re.compile(r"(?<![\w.])(\d{1,3}(?:,\d{3})+|\d+)(?![\w.])")


def _parse_pdf_inventory(data: bytes, catalog: dict[str, int]) -> tuple[dict[int, int], list[dict]]:
    """Stock counts from a PDF report: on each page, find catalog item names (case-insensitive,
    whitespace-collapsed so names wrapped across table lines still match), and take the first whole
    number after each name, before the next item name, as its quantity. Free-form layouts work as
    long as the quantity is the first number after the item name (e.g. Item | Unit | Qty | Par)."""
    try:
        from pypdf import PdfReader
        pages = [p.extract_text() or "" for p in PdfReader(io.BytesIO(data)).pages]
    except Exception as exc:  # noqa: BLE001 -- any parse failure is the uploader's file, not a 500
        raise HTTPException(400, f"Could not read the PDF: {exc}") from exc
    names = sorted(catalog, key=len, reverse=True)  # longest first: no partial-name matches
    pattern = re.compile("|".join(r"\s+".join(map(re.escape, n.split())) for n in names), re.IGNORECASE)
    updates: dict[int, int] = {}
    skipped: list[dict] = []
    for page_no, text in enumerate(pages, start=1):
        text = re.sub(r"\s+", " ", text)
        hits = list(pattern.finditer(text))
        for i, hit in enumerate(hits):
            name = re.sub(r"\s+", " ", hit.group(0)).lower()
            window = text[hit.end(): hits[i + 1].start() if i + 1 < len(hits) else len(text)][:120]
            qty = _QTY_RE.search(window)
            if not qty:
                skipped.append({"line": page_no, "reason": f"page {page_no}: no quantity after {hit.group(0)!r}"})
                continue
            updates[catalog[name]] = int(qty.group(1).replace(",", ""))
    return updates, skipped


@router.post("/inventory/upload")
async def upload_inventory(
    background: BackgroundTasks, file: UploadFile = File(...),
    current: CurrentUser = Depends(manager),
) -> dict:
    """Bulk upsert of this hospital's inventory from a CSV or a PDF.
    CSV columns (case-insensitive): item name (`item`/`item_name`/`name`) or `item_id`, plus
    `quantity` (or `quantity_available`/`qty`). Rows naming an item not in the catalog are skipped
    and reported, not created. PDF: see `_parse_pdf_inventory` (catalog names + the number after)."""
    data = await file.read()
    pool = await get_pool()
    catalog = {r["name"].lower(): r["id"] for r in await pool.fetch("SELECT id, name FROM items WHERE active")}
    valid_ids = set(catalog.values())
    updates: dict[int, int] = {}
    skipped = []
    is_pdf = data[:5] == b"%PDF-" or (file.filename or "").lower().endswith(".pdf")
    if is_pdf:
        updates, skipped = _parse_pdf_inventory(data, catalog)
        if not updates and not skipped:
            raise HTTPException(400, "No catalog items with quantities were found in the PDF")
        reader = []
    else:
        text = data.decode("utf-8-sig", errors="replace")
        reader = csv.DictReader(io.StringIO(text))
        if not reader.fieldnames:
            raise HTTPException(400, "Empty CSV")
    for line, raw in enumerate(reader, start=2):  # line 1 is the header
        row = {(k or "").strip().lower(): v for k, v in raw.items()}
        name, item_id, qty = _col(row, _NAME_COLS), _col(row, _ID_COLS), _col(row, _QTY_COLS)
        try:
            quantity = int(float(qty)) if qty is not None else None
        except ValueError:
            quantity = None
        if quantity is None or quantity < 0:
            skipped.append({"line": line, "reason": f"invalid quantity {qty!r}"})
            continue
        resolved = int(item_id) if item_id and item_id.isdigit() else catalog.get((name or "").lower())
        if resolved not in valid_ids:
            skipped.append({"line": line, "reason": f"unknown item {name or item_id!r}"})
            continue
        updates[resolved] = quantity
    if updates:
        async with pool.acquire() as conn, conn.transaction():
            await conn.executemany(
                """INSERT INTO inventory (hospital_id, item_id, quantity_available) VALUES ($1, $2, $3)
                   ON CONFLICT (hospital_id, item_id)
                   DO UPDATE SET quantity_available = EXCLUDED.quantity_available, updated_at = now()""",
                [(current.hospital_id, i, q) for i, q in updates.items()],
            )
        background.add_task(_resync, current.hospital_id)
    return {"updated": len(updates), "skipped": skipped}


# ---------- request supplies (requester) ----------

class NewRequest(BaseModel):
    item_id: int
    original_request_text: str | None = None
    quantity: int = Field(gt=0)
    urgency: Literal["NORMAL", "SOS"] = "NORMAL"
    needed_by: datetime | None = None
    notes: str | None = None


_REQUEST_SELECT = """SELECT r.*, i.name AS item_name, i.unit, i.category,
       rh.name AS requesting_hospital_name, ah.name AS accepted_by_name,
       (SELECT count(*) FROM request_targets t WHERE t.request_id = r.id) AS matched_hospitals
FROM requests r JOIN items i ON i.id = r.item_id
JOIN hospitals rh ON rh.id = r.requesting_hospital_id
LEFT JOIN hospitals ah ON ah.id = r.accepted_by_hospital_id"""


def _request_summary(r) -> dict:
    return {
        "id": r["id"],
        "item_name": r["item_name"],
        "quantity": r["quantity"],
        "unit": r["unit"],
        "urgency": r["urgency"],
        "needed_by": r["needed_by"],
        "status": r["status"],
        "accepted_by": (
            {"id": r["accepted_by_hospital_id"], "name": r["accepted_by_name"]}
            if r["accepted_by_hospital_id"] else None
        ),
        "matched_hospitals": r["matched_hospitals"],
        "created_at": r["created_at"],
    }


async def _create_request(pool, current: CurrentUser, body: NewRequest) -> dict:
    """Insert a request for the caller's hospital and match it (shared by POST /requests and
    confirming a watcher suggestion)."""
    if not await pool.fetchval("SELECT 1 FROM items WHERE id = $1 AND active", body.item_id):
        raise HTTPException(404, "Item not found")
    request_id = await pool.fetchval(
        """INSERT INTO requests (requesting_hospital_id, created_by, item_id, original_request_text,
               quantity, urgency, needed_by, notes)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id""",
        current.hospital_id, current.id, body.item_id, body.original_request_text,
        body.quantity, body.urgency, body.needed_by, body.notes,
    )
    # Synchronous for the demo: the response waits until targets exist.
    matched = await match_request(pool, request_id)
    r = await pool.fetchrow(f"{_REQUEST_SELECT} WHERE r.id = $1", request_id)
    return {
        "id": r["id"],
        "requesting_hospital": {"id": r["requesting_hospital_id"], "name": r["requesting_hospital_name"]},
        "item": {"id": r["item_id"], "name": r["item_name"], "unit": r["unit"]},
        "quantity": r["quantity"],
        "urgency": r["urgency"],
        "needed_by": r["needed_by"],
        "status": r["status"],
        "matched_hospitals": matched,
        "created_at": r["created_at"],
    }


@router.post("/requests", status_code=201)
async def create_request(body: NewRequest, current: CurrentUser = Depends(requester)) -> dict:
    return await _create_request(await get_pool(), current, body)


@router.get("/requests/mine")
async def my_requests(current: CurrentUser = Depends(requester)) -> list[dict]:
    pool = await get_pool()
    rows = await pool.fetch(
        f"{_REQUEST_SELECT} WHERE r.requesting_hospital_id = $1 ORDER BY r.created_at DESC",
        current.hospital_id,
    )
    return [_request_summary(r) for r in rows]


@router.get("/requests/{request_id}")
async def get_request(request_id: int, current: CurrentUser = Depends(requester_or_admin)) -> dict:
    pool = await get_pool()
    r = await pool.fetchrow(f"{_REQUEST_SELECT} WHERE r.id = $1", request_id)
    # 404, not 403, for another hospital's request: don't confirm it exists.
    if r is None or (current.role != "admin" and r["requesting_hospital_id"] != current.hospital_id):
        raise HTTPException(404, "Request not found")
    return {
        **_request_summary(r),
        "requesting_hospital": {"id": r["requesting_hospital_id"], "name": r["requesting_hospital_name"]},
        "item": {"id": r["item_id"], "name": r["item_name"], "category": r["category"], "unit": r["unit"]},
        "original_request_text": r["original_request_text"],
        "notes": r["notes"],
        "accepted_at": r["accepted_at"],
        "updated_at": r["updated_at"],
    }


@router.post("/requests/{request_id}/cancel")
async def cancel_request(request_id: int, current: CurrentUser = Depends(requester)) -> dict:
    pool = await get_pool()
    async with pool.acquire() as conn, conn.transaction():
        r = await conn.fetchrow(
            "SELECT status, requesting_hospital_id FROM requests WHERE id = $1 FOR UPDATE", request_id
        )
        if r is None or r["requesting_hospital_id"] != current.hospital_id:
            raise HTTPException(404, "Request not found")
        if r["status"] != "OPEN":
            raise HTTPException(409, f"Request no longer open (status {r['status']})")
        await conn.execute(
            "UPDATE requests SET status = 'CANCELLED', updated_at = now() WHERE id = $1", request_id
        )
        await conn.execute(
            """UPDATE request_targets SET status = 'CLOSED'
               WHERE request_id = $1 AND status = 'PENDING'""",
            request_id,
        )
    return {"request_id": request_id, "status": "CANCELLED"}


# ---------- manage inventory: incoming requests (inventory manager) ----------

TargetStatus = Literal["PENDING", "ACCEPTED", "REJECTED", "CLOSED"]


@router.get("/incoming-requests")
async def incoming_requests(
    status: TargetStatus | Literal["ALL"] | None = Query(default=None),
    current: CurrentUser = Depends(manager),
) -> list[dict]:
    """No ?status: every still-OPEN request targeted at this hospital (pending or rejected by
    us). ?status=X: this hospital's targets in status X, whatever the request's state.
    ?status=ALL: every request ever targeted at this hospital (history: accepted/closed too)."""
    pool = await get_pool()
    rows = await pool.fetch(
        """SELECT r.id AS request_id, r.quantity, r.urgency, r.needed_by, r.notes, r.created_at,
                  h.id AS rh_id, h.name AS rh_name, h.latitude, h.longitude,
                  i.id AS item_id, i.name AS item_name, i.category, i.unit,
                  t.distance_km, t.status AS target_status, inv.quantity_available
           FROM request_targets t
           JOIN requests r ON r.id = t.request_id
           JOIN hospitals h ON h.id = r.requesting_hospital_id
           JOIN items i ON i.id = r.item_id
           JOIN inventory inv ON inv.id = t.inventory_id
           WHERE t.target_hospital_id = $1
             AND (($2::text IS NULL AND r.status = 'OPEN') OR $2 = 'ALL' OR t.status = $2)
           ORDER BY (r.urgency = 'SOS') DESC, r.needed_by ASC NULLS LAST, r.created_at ASC""",
        current.hospital_id, status,
    )
    return [
        {
            "request_id": r["request_id"],
            "requesting_hospital": {
                "id": r["rh_id"], "name": r["rh_name"],
                "latitude": r["latitude"], "longitude": r["longitude"],
            },
            "item": {"id": r["item_id"], "name": r["item_name"], "category": r["category"], "unit": r["unit"]},
            "quantity": r["quantity"],
            "urgency": r["urgency"],
            "needed_by": r["needed_by"],
            "notes": r["notes"],
            "distance_km": r["distance_km"],
            "my_available_quantity": r["quantity_available"],
            "target_status": r["target_status"],
            "created_at": r["created_at"],
        }
        for r in rows
    ]


@router.post("/incoming-requests/{request_id}/accept")
async def accept_request(request_id: int, current: CurrentUser = Depends(manager)) -> dict:
    """First hospital to accept wins. One transaction, rows locked in a fixed order
    (request -> target -> inventory) so concurrent accepts serialize on the request row."""
    pool = await get_pool()
    async with pool.acquire() as conn, conn.transaction():
        req = await conn.fetchrow("SELECT * FROM requests WHERE id = $1 FOR UPDATE", request_id)
        target = req and await conn.fetchrow(
            """SELECT * FROM request_targets
               WHERE request_id = $1 AND target_hospital_id = $2 FOR UPDATE""",
            request_id, current.hospital_id,
        )
        if not target:
            raise HTTPException(404, "Request not found")
        if req["status"] == "ACCEPTED":
            raise HTTPException(409, "Request already accepted")
        if req["status"] != "OPEN":
            raise HTTPException(409, f"Request no longer open (status {req['status']})")
        if target["status"] != "PENDING":
            raise HTTPException(409, f"Your hospital already responded ({target['status']})")
        inv = await conn.fetchrow(
            "SELECT quantity_available FROM inventory WHERE id = $1 FOR UPDATE", target["inventory_id"]
        )
        if inv["quantity_available"] < req["quantity"]:
            raise HTTPException(
                409, f"Insufficient inventory: {inv['quantity_available']} available, {req['quantity']} requested"
            )
        remaining = await conn.fetchval(
            """UPDATE inventory SET quantity_available = quantity_available - $2, updated_at = now()
               WHERE id = $1 RETURNING quantity_available""",
            target["inventory_id"], req["quantity"],
        )
        await conn.execute(
            """UPDATE requests SET status = 'ACCEPTED', accepted_by_hospital_id = $2,
                   accepted_at = now(), updated_at = now() WHERE id = $1""",
            request_id, current.hospital_id,
        )
        await conn.execute(
            """UPDATE request_targets SET status = 'ACCEPTED', responded_by = $2, responded_at = now()
               WHERE id = $1""",
            target["id"], current.id,
        )
        await conn.execute(
            """UPDATE request_targets SET status = 'CLOSED'
               WHERE request_id = $1 AND id <> $2 AND status = 'PENDING'""",
            request_id, target["id"],
        )
    return {
        "request_id": request_id,
        "status": "ACCEPTED",
        "accepted_by_hospital_id": current.hospital_id,
        "remaining_inventory": remaining,
    }


@router.post("/incoming-requests/{request_id}/reject")
async def reject_request(request_id: int, current: CurrentUser = Depends(manager)) -> dict:
    pool = await get_pool()
    async with pool.acquire() as conn, conn.transaction():
        req = await conn.fetchrow("SELECT status FROM requests WHERE id = $1 FOR SHARE", request_id)
        target = req and await conn.fetchrow(
            """SELECT id, status FROM request_targets
               WHERE request_id = $1 AND target_hospital_id = $2 FOR UPDATE""",
            request_id, current.hospital_id,
        )
        if not target:
            raise HTTPException(404, "Request not found")
        if req["status"] != "OPEN":
            raise HTTPException(409, f"Request no longer open (status {req['status']})")
        if target["status"] != "PENDING":
            raise HTTPException(409, f"Your hospital already responded ({target['status']})")
        await conn.execute(
            """UPDATE request_targets SET status = 'REJECTED', responded_by = $2, responded_at = now()
               WHERE id = $1""",
            target["id"], current.id,
        )
    return {"request_id": request_id, "target_status": "REJECTED"}


# ---------- shortage watcher: suggestions + par levels (addition to the contract) ----------

SuggestionStatus = Literal["PENDING", "CONFIRMED", "DISMISSED", "RESOLVED"]


def _suggestion_out(r) -> dict:
    return {
        "id": r["id"],
        "item": {"id": r["item_id"], "name": r["item_name"], "category": r["category"], "unit": r["unit"]},
        "quantity_available": r["quantity_available"],
        "par_quantity": r["par_quantity"],
        "open_request_quantity": r["open_request_quantity"],
        "suggested_quantity": r["suggested_quantity"],
        "reason": r["reason"],
        "status": r["status"],
        "request_id": r["request_id"],
        "created_at": r["created_at"],
        "updated_at": r["updated_at"],
    }


_SUGGESTION_SELECT = """SELECT s.*, i.name AS item_name, i.category, i.unit
FROM suggestions s JOIN items i ON i.id = s.item_id"""


@router.get("/suggestions")
async def list_suggestions(
    status: SuggestionStatus = Query(default="PENDING"),
    current: CurrentUser = Depends(requester),
) -> list[dict]:
    """Requests the shortage watcher suggests for the caller's hospital (default: PENDING)."""
    pool = await get_pool()
    rows = await pool.fetch(
        f"{_SUGGESTION_SELECT} WHERE s.hospital_id = $1 AND s.status = $2 ORDER BY s.created_at DESC",
        current.hospital_id, status,
    )
    return [_suggestion_out(r) for r in rows]


class ConfirmSuggestion(BaseModel):
    quantity: int | None = Field(default=None, gt=0)   # default: the suggested quantity
    urgency: Literal["NORMAL", "SOS"] = "NORMAL"
    needed_by: datetime | None = None
    notes: str | None = None


@router.post("/suggestions/{suggestion_id}/confirm", status_code=201)
async def confirm_suggestion(
    suggestion_id: int, body: ConfirmSuggestion | None = None,
    current: CurrentUser = Depends(requester),
) -> dict:
    """A person turns the suggestion into a real request (matched like any other)."""
    body = body or ConfirmSuggestion()
    pool = await get_pool()
    # Claim it first (PENDING -> CONFIRMED) so a double click can't create two requests.
    s = await pool.fetchrow(
        """UPDATE suggestions SET status = 'CONFIRMED', updated_at = now()
           WHERE id = $1 AND hospital_id = $2 AND status = 'PENDING' RETURNING *""",
        suggestion_id, current.hospital_id,
    )
    if s is None:
        exists = await pool.fetchrow(
            "SELECT status FROM suggestions WHERE id = $1 AND hospital_id = $2", suggestion_id, current.hospital_id
        )
        if exists is None:
            raise HTTPException(404, "Suggestion not found")
        raise HTTPException(409, f"Suggestion is {exists['status']}, no longer pending")
    try:
        created = await _create_request(pool, current, NewRequest(
            item_id=s["item_id"],
            quantity=body.quantity or s["suggested_quantity"],
            urgency=body.urgency,
            needed_by=body.needed_by,
            notes=body.notes,
            original_request_text=f"Suggested by shortage watcher: {s['reason']}",
        ))
    except Exception:
        await pool.execute("UPDATE suggestions SET status = 'PENDING' WHERE id = $1", suggestion_id)
        raise
    await pool.execute("UPDATE suggestions SET request_id = $2 WHERE id = $1", suggestion_id, created["id"])
    return {"suggestion_id": suggestion_id, "status": "CONFIRMED", "request": created}


@router.post("/suggestions/{suggestion_id}/dismiss")
async def dismiss_suggestion(suggestion_id: int, current: CurrentUser = Depends(requester)) -> dict:
    pool = await get_pool()
    row = await pool.fetchrow(
        """UPDATE suggestions SET status = 'DISMISSED', updated_at = now()
           WHERE id = $1 AND hospital_id = $2 AND status = 'PENDING' RETURNING id""",
        suggestion_id, current.hospital_id,
    )
    if row is None:
        exists = await pool.fetchrow(
            "SELECT status FROM suggestions WHERE id = $1 AND hospital_id = $2", suggestion_id, current.hospital_id
        )
        if exists is None:
            raise HTTPException(404, "Suggestion not found")
        raise HTTPException(409, f"Suggestion is {exists['status']}, no longer pending")
    return {"suggestion_id": suggestion_id, "status": "DISMISSED"}


@router.get("/par-levels")
async def my_par_levels(current: CurrentUser = Depends(manager)) -> list[dict]:
    pool = await get_pool()
    rows = await pool.fetch(
        """SELECT p.item_id, i.name, i.category, i.unit, p.par_quantity,
                  COALESCE(inv.quantity_available, 0) AS quantity_available
           FROM par_levels p JOIN items i ON i.id = p.item_id
           LEFT JOIN inventory inv ON inv.hospital_id = p.hospital_id AND inv.item_id = p.item_id
           WHERE p.hospital_id = $1 ORDER BY i.category, i.name""",
        current.hospital_id,
    )
    return [
        {"item": {"id": r["item_id"], "name": r["name"], "category": r["category"], "unit": r["unit"]},
         "par_quantity": r["par_quantity"], "quantity_available": r["quantity_available"]}
        for r in rows
    ]


class ParPatch(BaseModel):
    par_quantity: int = Field(ge=0)


@router.put("/par-levels/{item_id}")
async def set_par_level(item_id: int, body: ParPatch, current: CurrentUser = Depends(manager)) -> dict:
    """Set this hospital's target stock for one item; the watcher reacts on its next cycle."""
    pool = await get_pool()
    if not await pool.fetchval("SELECT 1 FROM items WHERE id = $1 AND active", item_id):
        raise HTTPException(404, "Item not found")
    await pool.execute(
        """INSERT INTO par_levels (hospital_id, item_id, par_quantity) VALUES ($1, $2, $3)
           ON CONFLICT (hospital_id, item_id) DO UPDATE SET par_quantity = EXCLUDED.par_quantity, updated_at = now()""",
        current.hospital_id, item_id, body.par_quantity,
    )
    return {"item_id": item_id, "par_quantity": body.par_quantity}


# ---------- accept advisor + outbreak signals (additions to the contract) ----------

@router.get("/incoming-requests/{request_id}/advice")
async def accept_advice(request_id: int, current: CurrentUser = Depends(manager)) -> dict:
    """Should my hospital accept this incoming request? Rules decide, the LLM explains."""
    from .advisor import advise

    out = await advise(await get_pool(), request_id, current.hospital_id)
    if out is None:
        raise HTTPException(404, "Request not found")
    return out


def _signal_out(r) -> dict:
    return {
        "id": r["id"], "item": {"id": r["item_id"], "name": r["item_name"]},
        "multiplier": float(r["multiplier"]), "region": r["region"], "summary": r["summary"],
        "sources": json.loads(r["sources"]) if isinstance(r["sources"], str) else r["sources"],
        "origin": r["origin"], "active": r["active"], "expires_at": r["expires_at"], "created_at": r["created_at"],
    }


_SIGNAL_SELECT = "SELECT d.*, i.name AS item_name FROM demand_signals d JOIN items i ON i.id = d.item_id"


@router.get("/signals")
async def live_signals(current: CurrentUser = Depends(get_current_user)) -> list[dict]:
    """Live outbreak alerts (raised targets) -- for a banner on every dashboard."""
    pool = await get_pool()
    rows = await pool.fetch(f"{_SIGNAL_SELECT} WHERE d.active AND d.expires_at > now() ORDER BY d.created_at DESC")
    return [_signal_out(r) for r in rows]


class ManualSignal(BaseModel):
    item_id: int
    multiplier: float = Field(gt=1, le=5)
    days: int = Field(default=7, ge=1, le=30)
    summary: str = "Simulated outbreak (admin)"


@router.post("/admin/signals", status_code=201)
async def simulate_signal(body: ManualSignal, current: CurrentUser = Depends(admin)) -> dict:
    """Demo control: raise an item's targets without depending on real news."""
    pool = await get_pool()
    if not await pool.fetchval("SELECT 1 FROM items WHERE id = $1 AND active", body.item_id):
        raise HTTPException(404, "Item not found")
    sid = await pool.fetchval(
        """INSERT INTO demand_signals (item_id, multiplier, region, summary, origin, expires_at)
           VALUES ($1, $2, 'all hospitals', $3, 'manual', now() + make_interval(days => $4)) RETURNING id""",
        body.item_id, round(body.multiplier, 2), body.summary, body.days,
    )
    out = _signal_out(await pool.fetchrow(f"{_SIGNAL_SELECT} WHERE d.id = $1", sid))
    await record(pool, "admin", "signal_recorded",
                 f"Alert (admin): {body.summary}. Raised {out['item']['name']} targets x{body.multiplier:g} for {body.days} days.",
                 item_id=body.item_id, data={"signal_id": sid, "multiplier": body.multiplier, "days": body.days})
    return out


@router.post("/admin/signals/{signal_id}/end")
async def end_signal(signal_id: int, current: CurrentUser = Depends(admin)) -> dict:
    pool = await get_pool()
    row = await pool.fetchrow(
        """UPDATE demand_signals d SET active = false FROM items i
           WHERE d.id = $1 AND i.id = d.item_id RETURNING d.item_id, i.name""", signal_id)
    if row is None:
        raise HTTPException(404, "Signal not found")
    await record(pool, "admin", "signal_ended", f"Alert #{signal_id} ended: {row['name']} targets back to normal.",
                 item_id=row["item_id"], data={"signal_id": signal_id})
    return {"signal_id": signal_id, "active": False}


@router.post("/admin/scout/run")
async def run_scout_now(current: CurrentUser = Depends(admin)) -> dict:
    """Run one outbreak-scout cycle now (OpenAI + web search; ~30-90 s, costs one cycle)."""
    from .scout import run_once

    try:
        return await run_once(await get_pool())
    except Exception as e:  # noqa: BLE001 -- surface API/parse failures to the admin
        raise HTTPException(502, f"Scout run failed: {e!r}")


# ---------- agent activity feed ----------

@router.get("/agent-events")
async def agent_events(
    after_id: int | None = Query(default=None, ge=0),
    limit: int = Query(default=50, ge=1, le=200),
    current: CurrentUser = Depends(get_current_user),
) -> dict:
    """Agent messages for the caller, oldest first. First call: omit after_id -> the latest `limit`
    messages. Then poll with after_id = the returned last_id to get only new ones."""
    pool = await get_pool()
    scope = "TRUE" if current.role == "admin" else "(e.hospital_id IS NULL OR e.hospital_id = $3)"
    args = [after_id, limit] + ([] if current.role == "admin" else [current.hospital_id])
    if after_id is None:
        rows = await pool.fetch(
            f"""SELECT * FROM (SELECT e.*, i.name AS item_name FROM agent_events e
                    LEFT JOIN items i ON i.id = e.item_id
                    WHERE ($1::bigint IS NULL) AND {scope} ORDER BY e.id DESC LIMIT $2) x ORDER BY id""", *args)
    else:
        rows = await pool.fetch(
            f"""SELECT e.*, i.name AS item_name FROM agent_events e LEFT JOIN items i ON i.id = e.item_id
                WHERE e.id > $1 AND {scope} ORDER BY e.id LIMIT $2""", *args)
    events = [
        {"id": r["id"], "agent": r["agent"], "kind": r["kind"], "hospital_id": r["hospital_id"],
         "item": {"id": r["item_id"], "name": r["item_name"]} if r["item_id"] else None,
         "message": r["message"], "data": json.loads(r["data"]) if isinstance(r["data"], str) else r["data"],
         "created_at": r["created_at"]}
        for r in rows
    ]
    last_id = events[-1]["id"] if events else after_id
    if last_id is None:  # nothing at all yet: hand back the current high-water mark
        last_id = await pool.fetchval("SELECT COALESCE(max(id), 0) FROM agent_events")
    return {"events": events, "last_id": last_id}


# ---------- admin ----------

@router.get("/admin/overview")
async def admin_overview(current: CurrentUser = Depends(admin)) -> dict:
    pool = await get_pool()
    hospitals = await pool.fetch("SELECT * FROM hospitals ORDER BY id")
    inventory = await pool.fetch(
        f"{_INVENTORY_SELECT.replace('SELECT ', 'SELECT inv.hospital_id, ', 1)} ORDER BY inv.hospital_id, i.name"
    )
    requests = await pool.fetch(f"{_REQUEST_SELECT} ORDER BY r.created_at DESC")
    targets = await pool.fetch("SELECT * FROM request_targets ORDER BY request_id, target_hospital_id")
    return {
        "hospitals": [dict(r) for r in hospitals],
        "inventory": [{"hospital_id": r["hospital_id"], **_inventory_out(r)} for r in inventory],
        "requests": [
            {**_request_summary(r), "requesting_hospital_id": r["requesting_hospital_id"]} for r in requests
        ],
        "request_targets": [dict(r) for r in targets],
    }


@router.post("/admin/rag-sync")
async def admin_rag_sync(current: CurrentUser = Depends(admin)) -> list[dict]:
    """Push every hospital's central inventory into its RAG store (also runs at startup)."""
    pool = await get_pool()
    out = []
    for r in await pool.fetch("SELECT id FROM hospitals ORDER BY id"):
        try:
            out.append(await sync_hospital_to_rag(pool, r["id"]))
        except Exception as e:  # noqa: BLE001
            out.append({"hospital_id": r["id"], "error": repr(e)})
    return out
