"""Request matching (RAG suggests, Postgres decides) and central-inventory -> RAG sync."""

import asyncio
import logging
import os

from . import rag_client
from .config import hospital_by_id
from .geo import haversine_km
from .rag_docs import inventory_record

log = logging.getLogger("matching")

MATCH_RADIUS_KM = float(os.environ.get("MATCH_RADIUS_KM", "50"))
RAG_TOP_K = int(os.environ.get("RAG_TOP_K", "5"))


def _rag_url(hospital_id: str) -> str | None:
    h = hospital_by_id(hospital_id)
    return h.get("rag_url") if h else None


async def match_request(pool, request_id: int) -> int:
    """Create one request_targets row per nearby hospital with a valid match. Returns the count.

    A RAG failure for one hospital skips that hospital; it never fails the whole request.
    """
    req = await pool.fetchrow(
        """SELECT r.*, i.name AS item_name, h.latitude, h.longitude
           FROM requests r JOIN items i ON i.id = r.item_id
           JOIN hospitals h ON h.id = r.requesting_hospital_id WHERE r.id = $1""",
        request_id,
    )
    others = await pool.fetch(
        "SELECT id, latitude, longitude FROM hospitals WHERE id <> $1", req["requesting_hospital_id"]
    )
    nearby = []
    for h in others:
        d = haversine_km(req["latitude"], req["longitude"], h["latitude"], h["longitude"])
        if d <= MATCH_RADIUS_KM and _rag_url(h["id"]):
            nearby.append((h["id"], round(d, 1)))
    if not nearby:
        return 0

    query_text = " ".join(
        p for p in (req["item_name"], req["original_request_text"], req["notes"]) if p
    )
    results = await asyncio.gather(
        *(rag_client.query(_rag_url(hid), query_text, RAG_TOP_K) for hid, _ in nearby),
        return_exceptions=True,
    )

    created = 0
    async with pool.acquire() as conn:
        for (hospital_id, distance), hits in zip(nearby, results):
            if isinstance(hits, Exception):
                log.warning("RAG query failed for %s, skipping: %r", hospital_id, hits)
                continue
            best = await _best_valid_hit(conn, req, hospital_id, hits)
            if best is None:
                continue
            inv, score = best
            status = await conn.execute(
                """INSERT INTO request_targets (request_id, target_hospital_id, inventory_id,
                       distance_km, available_at_match, rag_score)
                   SELECT $1, $2, $3, $4, $5, $6
                   WHERE EXISTS (SELECT 1 FROM requests WHERE id = $1 AND status = 'OPEN')
                   ON CONFLICT (request_id, target_hospital_id) DO NOTHING""",
                request_id, hospital_id, inv["id"], distance, inv["quantity_available"], score,
            )
            created += status.endswith(" 1")
    return created


async def _best_valid_hit(conn, req, hospital_id: str, hits: list[dict]):
    """Highest-scoring hit that Postgres confirms: right hospital, same item, enough stock.
    The quantity in RAG metadata is never trusted."""
    for hit in sorted(hits, key=lambda h: h.get("score") or 0, reverse=True):
        try:
            inventory_id = int((hit.get("metadata") or {})["inventory_id"])
        except (KeyError, TypeError, ValueError):
            continue
        inv = await conn.fetchrow("SELECT * FROM inventory WHERE id = $1", inventory_id)
        if (
            inv is not None
            and inv["hospital_id"] == hospital_id
            and inv["item_id"] == req["item_id"]
            and inv["quantity_available"] >= req["quantity"]
        ):
            return inv, hit.get("score")
    return None


async def sync_hospital_to_rag(pool, hospital_id: str) -> dict:
    """Replace a hospital's RAG inventory documents with its current central inventory rows."""
    url = _rag_url(hospital_id)
    if not url:
        raise RuntimeError(f"No rag_url configured for {hospital_id}")
    rows = await pool.fetch(
        """SELECT inv.id, inv.quantity_available, i.id AS item_id, i.name, i.category, i.unit
           FROM inventory inv JOIN items i ON i.id = inv.item_id
           WHERE inv.hospital_id = $1 AND i.active ORDER BY inv.id""",
        hospital_id,
    )
    records = [
        inventory_record(r["id"], r["item_id"], r["name"], r["category"], r["unit"], r["quantity_available"])
        for r in rows
    ]
    if not records:
        return {"hospital_id": hospital_id, "chunks_stored": 0}
    result = await rag_client.ingest_records(url, records)
    return {"hospital_id": hospital_id, **result}


async def sync_all_to_rag(pool, attempts: int = 5, delay: float = 10.0) -> None:
    """Optional startup sync (RAG_SYNC_ON_STARTUP=true), retried: in k8s the RAG pods may come
    up after backend-api. Off by default -- the hospital-db images already ship the seed
    inventory's embeddings, and PATCH /inventory re-syncs a hospital when it changes."""
    pending = [r["id"] for r in await pool.fetch("SELECT id FROM hospitals ORDER BY id")]
    for attempt in range(attempts):
        failed = []
        for hid in pending:
            try:
                log.info("RAG sync: %s", await sync_hospital_to_rag(pool, hid))
            except Exception as e:  # noqa: BLE001 -- keep trying the others
                log.warning("RAG sync failed for %s (attempt %d): %r", hid, attempt + 1, e)
                failed.append(hid)
        if not failed:
            return
        pending = failed
        await asyncio.sleep(delay)
    log.error("RAG sync gave up for %s; use POST /api/v1/admin/rag-sync", pending)
