# Equilibrium backend API: frontend contract

The website talks **only** to this API, never to RAG services or agents directly.

- **Base URL:** local `http://localhost:8080`; deployed URL TBD. The website reads it from `NEXT_PUBLIC_API_BASE_URL`.
- **Typed client already exists:** `website/lib/api.ts` (one function per route) + `website/lib/types.ts`. Use those rather than hand-rolling fetches.
- **CORS:** only origins in the backend's `ALLOWED_ORIGINS` env var are allowed (default `http://localhost:3000`). If the frontend runs on another port or domain, tell the backend owner.
- All bodies are JSON unless noted. Errors are `{"detail": "<message>"}` with a non-2xx status.

## Auth

`POST /auth/login`

```json
// request
{ "username": "hospital-a", "password": "equilibrium-demo" }
// 200
{ "token": "eyJ...", "role": "hospital", "hospital_id": "hospital-a" }
// admin login -> { "token": "...", "role": "admin", "hospital_id": null }
// 401 -> { "detail": "Invalid username or password" }
```

Demo accounts (all password `equilibrium-demo`): `hospital-a`, `hospital-b`, `hospital-c`, `admin`.

Every other route (except `GET /health`) needs the header:

```
Authorization: Bearer <token>
```

| Status | Meaning | Frontend should... |
|---|---|---|
| 401 | missing / invalid / expired token (12h TTL) | clear stored token, go to `/login` |
| 403 | wrong role (hospital calling `/admin/*` or vice versa), or not a party to a transaction | show "not allowed" |
| 404 | transaction id doesn't exist | |
| 409 | transaction is no longer `pending_approval` (someone already settled/rejected it, or the orchestrator withdrew a donation proposal), or a donation proposal whose category a hospital now needs | refetch transactions, show message from `detail` |

## Hospital routes (role `hospital`, always scoped to the logged-in hospital)

### `POST /hospitals/me/assets/upload`: upload inventory
**multipart/form-data**, field name `file`. CSV or PDF (or plain text).
Don't set `Content-Type` yourself; let the browser add the multipart boundary.

Only rows whose `category` is a par-level category are analyzed: `flu_vaccine`, `pediatric_antiviral`, `antimalarial`, `iv_catheter`, `chickenpox_treatment` (see `sample-data/hospital-{a,b,c}.csv` for demo files).
CSV columns recognized for structured data (case-insensitive, first match wins):
quantity = `quantity|qty|amount|count`, unit = `unit|units|uom`, category = `category|type|item_type`.

```csv
item,category,quantity,unit
Influenza vaccine (quadrivalent) 0.5mL doses,flu_vaccine,2500,doses
IV catheter 20G peripheral,iv_catheter,900,units
```
```json
// 200
{ "filename": "inventory.csv", "chunks_stored": 2 }
```
Re-uploading a file **with the same filename replaces** that file's earlier rows (no duplicates).
Upload takes a few seconds (it embeds every row), so show a spinner.

### `GET /hospitals/me/assets`: raw inventory as uploaded
```json
[
  {
    "content": "item: N95 respirator masks, category: ppe, quantity: 5000, unit: masks",
    "metadata": { "source_filename": "inventory.csv", "row_index": 1,
                  "quantity": "5000", "unit": "masks", "category": "ppe" }
  }
]
```

### `GET /hospitals/me/status`: classified surplus/deficit (written by the Analysis agent)
Empty `[]` until the agents have run a cycle.
```json
[
  { "item_description": "...", "category": "flu_vaccine", "quantity": "2500", "unit": "doses",
    "par_level": "500", "status": "surplus", "as_of": "2026-12-05T16:12:12.98Z" }
]
```
`status` is one of `"surplus" | "deficit" | "ok"`. `par_level` is the *effective* par (base × any active outbreak multiplier). Rule: quantity < 0.5×par → deficit, > 1.5×par → surplus.

### `GET /hospitals/me/transactions`: transactions where this hospital is either side
```json
[
  { "id": 7, "from_hospital": "hospital-a", "to_hospital": "hospital-b",
    "item_description": "Influenza vaccine (quadrivalent) 0.5mL doses", "category": "flu_vaccine", "quantity": "1100",
    "status": "pending_approval", "approved_by_from": true, "approved_by_to": false,
    "created_at": "...", "updated_at": "...", "notes": null }
]
```
- `from_hospital` = the one **giving** (surplus), `to_hospital` = the one **receiving** (deficit).
- "Has *my* side approved?" = `approved_by_from` if I'm `from_hospital`, else `approved_by_to`.
- `status`: `pending_approval` → `settled` (both approved) | `rejected` (either rejected). Nothing expires: agents only propose, humans decide.
- Donation proposals have `to_hospital: null` (offered by the orchestrator for surplus no hospital needs): the giver's approval alone → `donated`; reject → `rejected`; `withdrawn` if a hospital becomes short of that category while it's still pending.
- Only show Approve/Reject buttons when `status === "pending_approval"` (and hide Approve if my side already approved).

### `POST /hospitals/me/transactions/{id}/approve`
### `POST /hospitals/me/transactions/{id}/reject`
No body. Returns the updated transaction (same shape as above).
Approve only flips `status` to `settled` once **both** hospitals have approved. 409 if it's no longer pending.

## Admin routes (role `admin`)

### `GET /admin/hospitals`
```json
[ { "id": "hospital-a", "name": "Hospital A", "rag_url": "..." } ]
```
(`rag_url` is internal; ignore it, use `id`/`name` only.)

### `GET /admin/overview`: everything for the cross-hospital dashboard
```json
{
  "asset_status": [ { "id": 1, "hospital_id": "hospital-a", "item_description": "...",
                      "category": "...", "quantity": "...", "unit": "...", "par_level": "...",
                      "status": "deficit", "as_of": "..." } ],
  "transactions": [ /* same shape as hospital transactions, all hospitals */ ],
  "pipeline_health": {
    "snapshot": { "transactions_by_status": { "pending_approval": 2, "settled": 1 },
                  "open_deficits": 3, "open_surplus": 4 },
    "recorded_at": "..."
  }
}
```
`pipeline_health` is `null` until the orchestrator has run once. Poll this every ~5–10s for a live-feeling demo.

### `POST /admin/simulate-outbreak`: demo control
```json
// request (region and source optional)
{ "category": "flu_vaccine", "region": "national", "demand_multiplier": 3.0, "source": "manual override" }
// 200
{ "id": 1, "category": "flu_vaccine", "region": "national", "demand_multiplier": "3",
  "source": "manual override", "detected_at": "...", "active": true }
```
Raises effective par levels for that category, so on the agents' next cycle (~30s) items flip to `deficit` and matches appear as `pending_approval` transactions.
Category must be one of the par-level categories (`agents-service/config/par_levels.json`); anything else has no effect.
For the demo buttons: **flu** = send one request each for `flu_vaccine` and `pediatric_antiviral`; **malaria** = `antimalarial`.

### `POST /admin/end-outbreak`: the "off" half of the toggle
```json
// request: omit category (or send {}) to end ALL active outbreaks
{ "category": "flu_vaccine" }
// 200
{ "deactivated": 1 }
```
Statuses return to baseline on the agents' next cycle. Already-proposed transactions are not touched.

### `GET /admin/signals`: currently active outbreaks (to render toggle state)
```json
[ { "id": 3, "category": "flu_vaccine", "region": "national", "demand_multiplier": "3",
    "source": "manual override", "detected_at": "...", "active": true } ]
```

## Gotchas

- **Numbers come back as strings**: `quantity`, `par_level`, `demand_multiplier` are Postgres NUMERIC → JSON strings like `"1200"`. Use `Number(x)` before math/formatting. (CSV metadata quantities are strings too.)
- Timestamps are ISO-8601 UTC strings.
- The pipeline is asynchronous (agents poll every ~30s): after an upload or outbreak simulation, data shows up on the next poll, not in the response. Poll, don't expect instant results.
