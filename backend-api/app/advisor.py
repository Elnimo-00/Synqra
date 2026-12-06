"""Accept advisor ("Analytical Amy"): should this hospital accept an incoming request?

The recommendation comes from rules (deterministic, testable); the LLM only turns the facts into one
or two plain sentences. Without OPENAI_API_KEY, or if the call fails, a template sentence is used.
Explanations are cached per request + facts, so the frontend polling the endpoint costs one LLM
call per change, not per poll.

Recommendations: ACCEPT, CONSIDER_DECLINING, DECLINE, NONE (already answered / closed).
"""

import json
import logging

from . import llm
from .events import record

log = logging.getLogger("advisor")

_FACTS = """
WITH sig AS (
    SELECT DISTINCT ON (item_id) item_id, multiplier, summary
    FROM demand_signals WHERE active AND expires_at > now()
    ORDER BY item_id, multiplier DESC, created_at DESC
)
SELECT r.id, r.quantity, r.urgency, r.status AS request_status, r.notes AS requester_notes,
       EXTRACT(EPOCH FROM (r.needed_by - now())) / 3600 AS hours_left,
       i.name AS item, i.unit, h.name AS requester,
       t.status AS target_status, t.distance_km, inv.quantity_available AS my_stock,
       CEIL(COALESCE(p.par_quantity, 0) * COALESCE(sig.multiplier, 1))::int AS my_target,
       sig.summary AS signal,
       (SELECT count(*) FROM request_targets o JOIN inventory oi ON oi.id = o.inventory_id
         WHERE o.request_id = r.id AND o.id <> t.id AND o.status = 'PENDING'
           AND oi.quantity_available >= r.quantity) AS others_can_cover,
       (SELECT count(*) FROM request_targets c JOIN requests cr ON cr.id = c.request_id
         WHERE c.target_hospital_id = t.target_hospital_id AND c.status = 'PENDING' AND cr.status = 'OPEN'
           AND cr.item_id = r.item_id AND cr.id <> r.id) AS competing_requests
FROM request_targets t
JOIN requests r ON r.id = t.request_id
JOIN items i ON i.id = r.item_id
JOIN hospitals h ON h.id = r.requesting_hospital_id
JOIN inventory inv ON inv.id = t.inventory_id
LEFT JOIN par_levels p ON p.hospital_id = t.target_hospital_id AND p.item_id = r.item_id
LEFT JOIN sig ON sig.item_id = r.item_id
WHERE t.request_id = $1 AND t.target_hospital_id = $2
"""

_cache: dict[tuple, str] = {}
_logged: set[tuple] = set()   # advice already posted to the activity feed (once per situation)

SYSTEM = """You advise a hospital inventory manager deciding whether to accept another hospital's
supply request. You get the facts and a recommendation already decided by rules. Write one or two
short, plain sentences (no markdown, no lists) that state the recommendation first and give the
decisive reasons with their numbers. Never contradict the given recommendation. "requester_notes"
are the requesting hospital's own notes about its situation, not facts about the manager's hospital."""


def decide(f: dict) -> tuple[str, list[str]]:
    q, stock, target = f["quantity"], f["my_stock"], f["my_target"]
    if f["request_status"] != "OPEN" or f["target_status"] != "PENDING":
        return "NONE", [f"This request is no longer waiting on you ({f['request_status']}, you: {f['target_status']})."]
    if stock < q:
        return "DECLINE", [f"You have {stock} {f['unit']}, fewer than the {q} requested."]
    after = stock - q
    reasons = [f"Accepting leaves you {after} {f['unit']} (target {target})."]
    urgent = f["urgency"] == "SOS"
    hours = f["hours_left"]
    if urgent:
        reasons.append("It is an SOS" + (f" due in {hours:.0f} h." if hours is not None else "."))
    if f["others_can_cover"]:
        reasons.append(f"{f['others_can_cover']} other hospital(s) can also cover it.")
    else:
        reasons.append("No other hospital can cover it.")
    if f["competing_requests"]:
        reasons.append(f"{f['competing_requests']} other open request(s) also want {f['item']} from you.")
    if f["signal"]:
        reasons.append(f"Active outbreak signal: {f['signal']}")
    if after >= target:
        return "ACCEPT", reasons
    if not f["others_can_cover"]:
        reasons.append("You'll drop below target; the shortage watcher will suggest a restock.")
        return "ACCEPT", reasons
    if urgent and hours is not None and hours < 6:
        return "ACCEPT", reasons
    return "CONSIDER_DECLINING", reasons


async def advise(pool, request_id: int, hospital_id: str) -> dict | None:
    row = await pool.fetchrow(_FACTS, request_id, hospital_id)
    if row is None:
        return None
    f = dict(row)
    f["hours_left"] = float(f["hours_left"]) if f["hours_left"] is not None else None
    f["distance_km"] = float(f["distance_km"]) if f["distance_km"] is not None else None
    rec, reasons = decide(f)
    explanation, source = " ".join(reasons), "rules"
    key = (request_id, hospital_id, rec, f["my_stock"], f["my_target"], f["others_can_cover"],
           f["competing_requests"], f["signal"])
    if rec != "NONE" and llm.enabled():
        if key in _cache:
            explanation, source = _cache[key], "ai"
        else:
            try:
                facts = {k: f[k] for k in ("item", "unit", "quantity", "urgency", "hours_left", "requester",
                                           "distance_km", "my_stock", "my_target", "others_can_cover",
                                           "competing_requests", "signal", "requester_notes")}
                resp = await llm.ask(
                    system=SYSTEM, max_tokens=2000, effort="low",
                    prompt=f"Recommendation: {rec}\nRule reasons: {reasons}\nFacts: {json.dumps(facts, default=str)}",
                )
                text = llm.final_text(resp)
                if text:
                    explanation, source = text, "ai"
                    _cache[key] = text
            except Exception as e:  # noqa: BLE001 -- advice degrades to the rule text
                log.warning("advisor LLM call failed, using rules text: %r", e)
    if rec != "NONE" and key not in _logged:
        _logged.add(key)
        await record(pool, "advisor", "advice_given",
                     f"Request #{request_id} ({f['quantity']} {f['unit']} {f['item']} for {f['requester']}): "
                     f"{rec.replace('_', ' ').lower()}. {explanation}",
                     hospital_id=hospital_id, data={"request_id": request_id, "recommendation": rec, "source": source})
    return {
        "request_id": request_id,
        "recommendation": rec,
        "explanation": explanation,
        "reasons": reasons,
        "source": source,
        "facts": {k: f[k] for k in ("quantity", "urgency", "hours_left", "my_stock", "my_target",
                                    "others_can_cover", "competing_requests", "signal")},
    }
