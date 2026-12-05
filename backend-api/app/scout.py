"""Outbreak scout agent: `python -m app.scout` (own Deployment, backend-api image).

Every SCOUT_INTERVAL_SECONDS (default 6h -- each cycle is a Claude request with up to
SCOUT_MAX_SEARCHES web searches, so it is the expensive agent) Claude searches recent news for
outbreaks or events near the hospitals that would raise demand for catalog items, and returns
structured signals. Validated signals go into demand_signals; the shortage watcher then raises
those items' targets and drafts requests before stock runs out. Humans still confirm everything.

Validation (Claude only proposes): known item_id, multiplier clamped to 1.1-3.0, 1-14 days, at
least one source URL, and no new signal for an item that already has a live one at least as strong.
"""

import asyncio
import json
import logging
import os

from . import llm
from .db import get_pool
from .events import record

log = logging.getLogger("scout")
INTERVAL = float(os.environ.get("SCOUT_INTERVAL_SECONDS", "21600"))
MAX_SEARCHES = int(os.environ.get("SCOUT_MAX_SEARCHES", "5"))

SYSTEM = """You are the outbreak scout for a network of hospitals that share medical supplies.
Search recent news and public-health sources for outbreaks or events near the hospitals that
would raise demand for items in their catalog over the next two weeks: infectious disease waves
(influenza, RSV, COVID, measles, TB), mass-casualty incidents, extreme weather, or blood shortages.

Rules:
- Report only credible, recent findings (published within the last 14 days) from health agencies,
  hospitals or established news outlets, relevant to the hospitals' region.
- Map each finding to specific catalog item ids. Choose a demand multiplier from 1.1 to 3.0 and a
  duration of 1 to 14 days, proportionate to the evidence.
- Every signal needs at least one source URL you actually found.
- If nothing credible is happening, return an empty list. Do not invent signals.

Finish with only a JSON object, no other text:
{"signals": [{"item_id": 7, "multiplier": 2.0, "days": 7,
  "summary": "one sentence: what is happening and where", "sources": ["https://..."]}]}"""


async def _context(pool) -> tuple[str, list[dict]]:
    hospitals = await pool.fetch("SELECT name, address FROM hospitals ORDER BY id")
    items = [dict(r) for r in await pool.fetch("SELECT id, name, category FROM items WHERE active ORDER BY id")]
    lines = ["Hospitals:"] + [f"- {h['name']}, {h['address']}" for h in hospitals]
    lines += ["", "Catalog items (id: name, category):"] + [f"- {i['id']}: {i['name']}, {i['category']}" for i in items]
    return "\n".join(lines), items


def _validate(raw: dict, item_ids: set[int]) -> list[dict]:
    out = []
    for s in (raw.get("signals") or [])[:10]:
        try:
            item_id = int(s["item_id"])
            mult = round(min(3.0, max(1.1, float(s["multiplier"]))), 2)
            days = int(min(14, max(1, int(s.get("days", 7)))))
            summary = str(s["summary"]).strip()[:500]
            sources = [str(u) for u in (s.get("sources") or []) if str(u).startswith("http")][:5]
        except (KeyError, TypeError, ValueError):
            continue
        if item_id in item_ids and summary and sources:
            out.append({"item_id": item_id, "multiplier": mult, "days": days, "summary": summary, "sources": sources})
    return out


async def run_once(pool) -> dict:
    """One scout cycle. Returns what was found and recorded (also used by the admin trigger)."""
    if not llm.enabled():
        return {"status": "disabled", "detail": "ANTHROPIC_API_KEY not set", "recorded": []}
    context, items = await _context(pool)
    resp = await llm.ask(
        system=SYSTEM,
        prompt=f"{context}\n\nSearch now and report demand signals for these hospitals.",
        effort="medium",
        tools=[{"type": "web_search_20260318", "name": "web_search", "max_uses": MAX_SEARCHES}],
    )
    proposed = _validate(llm.parse_json(llm.final_text(resp)), {i["id"] for i in items})
    region = "near the network's hospitals"
    recorded = []
    async with pool.acquire() as conn:
        for s in proposed:
            stronger = await conn.fetchval(
                """SELECT 1 FROM demand_signals WHERE item_id = $1 AND active AND expires_at > now()
                   AND multiplier >= $2""",
                s["item_id"], s["multiplier"],
            )
            if stronger:
                continue
            sid = await conn.fetchval(
                """INSERT INTO demand_signals (item_id, multiplier, region, summary, sources, origin, expires_at)
                   VALUES ($1, $2, $3, $4, $5::jsonb, 'scout', now() + make_interval(days => $6)) RETURNING id""",
                s["item_id"], s["multiplier"], region, s["summary"], json.dumps(s["sources"]), s["days"],
            )
            recorded.append({"id": sid, **s})
            name = next(i["name"] for i in items if i["id"] == s["item_id"])
            await record(conn, "scout", "signal_recorded",
                         f"Outbreak alert: {s['summary']} Raised {name} targets x{s['multiplier']:g} for {s['days']} days.",
                         item_id=s["item_id"], data={"signal_id": sid, "multiplier": s["multiplier"],
                                                     "days": s["days"], "sources": s["sources"]})
        await record(conn, "scout", "scan_completed",
                     f"Scanned recent news: {len(proposed)} possible signal(s), {len(recorded)} new alert(s) recorded."
                     if proposed else "Scanned recent news: no credible outbreak signals near the hospitals.",
                     data={"proposed": len(proposed), "recorded": len(recorded), "model": resp.model})
    usage = getattr(resp, "usage", None)
    log.info("scout: %d proposed, %d recorded (model %s, in %s / out %s tokens)", len(proposed), len(recorded),
             resp.model, getattr(usage, "input_tokens", "?"), getattr(usage, "output_tokens", "?"))
    return {"status": "ok", "model": resp.model, "proposed": proposed, "recorded": recorded}


async def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(message)s")
    pool = await get_pool()
    log.info("outbreak scout started (model %s), every %ss", llm.MODEL, INTERVAL)
    while True:
        try:
            await run_once(pool)
        except Exception:  # noqa: BLE001 -- a failed cycle (API error, bad JSON) waits for the next one
            log.exception("scout cycle failed")
        await asyncio.sleep(INTERVAL)


if __name__ == "__main__":
    asyncio.run(main())
