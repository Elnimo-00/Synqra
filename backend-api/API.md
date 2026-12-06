# Equilibrium backend API: MVP frontend contract

This implements the team's confirmed MVP backend contract. The frontend talks **only** to this API.

- **Base URL:** local `http://localhost:8000`. Deployed URL TBD.
- **CORS:** only origins in the backend's `ALLOWED_ORIGINS` env var are allowed (default `http://localhost:3000`). Tell the backend owner if the frontend runs on another origin.
- JSON in and out. Timestamps are ISO-8601 UTC (`2026-12-06T02:00:00Z`). All quantities are integers.
- **Every error** is `{"detail": "<human-readable message>"}`, including 422 validation errors.
- Poll every 5–10 s for updates. There are no WebSockets.

| Status | Meaning |
|---|---|
| 400 | invalid input |
| 401 | missing/invalid/expired token (12h TTL): clear the token and go to login |
| 403 | wrong role for this endpoint |
| 404 | request/item not found, **or it belongs to another hospital** (a hospital can't tell whether another hospital's request exists) |
| 409 | `Request already accepted` · `Request no longer open (status …)` · `Insufficient inventory: …` · `Your hospital already responded (…)`. Refetch and show `detail` |
| 422 | validation failure (e.g. `quantity: Input should be greater than 0`) |
| 500 | server failure |

## Demo accounts (password `equilibrium-demo` for all)

| username | role | hospital |
|---|---|---|
| `hospital-a-requester` / `hospital-a-manager` | requester / inventory_manager | hospital-a, Northside General |
| `hospital-b-requester` / `hospital-b-manager` | requester / inventory_manager | hospital-b, Riverside Medical |
| `hospital-c-requester` / `hospital-c-manager` | requester / inventory_manager | hospital-c, Lakeview Community Hospital |
| `admin` | admin | none |

Seed data: 8 catalog items, inventory at every hospital, and 3 open demo requests: A needs O-neg ×5 (SOS), C needs N95 ×200 (SOS), A needs IV saline ×40 (NORMAL). `hospital-b-manager` sees all three, from both A and C.

## Auth

`POST /auth/login` `{ "username", "password" }` →
```json
{ "token": "eyJ...", "user": { "id": 4, "name": "Hospital B Manager", "role": "inventory_manager", "hospital_id": "hospital-b" } }
```
`GET /auth/me` → the same `user` object. Send `Authorization: Bearer <token>` on every call except `/auth/login` and `/health`.

## Any logged-in user

- `GET /api/v1/items` → `[{ id, name, category, unit }]` (fills the request form's item picker)
- `GET /api/v1/hospitals` → `[{ id, name, address, latitude, longitude }]` (map pins, including your own hospital's location). Contains no inventory.

## Request Supplies portal (role `requester` or `inventory_manager`)

Managers can also use these routes, always for their own hospital. That way one manager login runs the whole hospital UI. Requester accounts can only use this section.

`POST /api/v1/requests` (201). Matching runs synchronously, so expect **1–3 s**: show a spinner.
```json
{ "item_id": 1, "original_request_text": "Need O-negative blood for emergency surgery", "quantity": 5,
  "urgency": "SOS", "needed_by": "2026-12-05T21:00:00-05:00", "notes": "Emergency surgery scheduled" }
```
Only `item_id` and `quantity` are required. `urgency` defaults to `NORMAL`.
→ `{ id, requesting_hospital: {id, name}, item: {id, name, unit}, quantity, urgency, needed_by, status: "OPEN", matched_hospitals, created_at }`.
`matched_hospitals: 0` means no nearby hospital has enough stock right now. The request still exists as `OPEN`.

`GET /api/v1/requests/mine` → newest first:
```json
[{ "id": 17, "item_name": "O negative blood", "quantity": 5, "unit": "units", "urgency": "SOS",
   "needed_by": "...", "status": "ACCEPTED", "accepted_by": { "id": "hospital-b", "name": "Riverside Medical" },
   "matched_hospitals": 2, "created_at": "..." }]
```
`accepted_by` is `null` until a hospital accepts. Request status: `OPEN | ACCEPTED | CANCELLED | COMPLETED`.

`GET /api/v1/requests/{id}` → the same object plus `requesting_hospital`, `item {id,name,category,unit}`, `original_request_text`, `notes`, `accepted_at`, `updated_at`. Only the requesting hospital and admin can read it.

`POST /api/v1/requests/{id}/cancel` → `{ request_id, status: "CANCELLED" }`. Only works while the request is `OPEN`; otherwise 409.

## Manage Inventory portal (role `inventory_manager`)

`GET /api/v1/incoming-requests` returns the data for both the map and the SOS list, sorted SOS first, then earliest `needed_by`, then oldest:
```json
[{ "request_id": 17,
   "requesting_hospital": { "id": "hospital-a", "name": "Northside General", "latitude": 40.7128, "longitude": -74.006 },
   "item": { "id": 1, "name": "O negative blood", "category": "Lab & blood", "unit": "units" },
   "quantity": 5, "urgency": "SOS", "needed_by": "...", "notes": "...", "distance_km": 3.3,
   "my_available_quantity": 20, "target_status": "PENDING", "created_at": "..." }]
```
- With no query parameter it returns every **still-open** request targeted at your hospital: ones you haven't answered (`PENDING`) and ones you `REJECTED`. Once another hospital accepts a request, it drops out.
- `?status=PENDING|ACCEPTED|REJECTED|CLOSED` returns your targets in that status, whatever the request's state. For example, `?status=ACCEPTED` gives "requests we fulfilled".
- `?status=ALL` returns every request ever targeted at your hospital, whatever its state: pending, accepted (by you), rejected, and closed (filled elsewhere or cancelled). Use it for history views and status counts; the default (open only) suits the action list.
- `my_available_quantity` is your **current** stock, read live.

`POST /api/v1/incoming-requests/{requestId}/accept` (no body) → `{ request_id, status: "ACCEPTED", accepted_by_hospital_id, remaining_inventory }`.
The first hospital to accept wins. Accept runs atomically: it checks the request is still open and you still have enough stock, deducts the stock, and closes the request for everyone else. A loser gets 409.

`POST /api/v1/incoming-requests/{requestId}/reject` (no body) → `{ request_id, target_status: "REJECTED" }`. Only your hospital's target changes; the request stays open for other hospitals.

`GET /api/v1/inventory` → `[{ id, item: {id, name, category, unit}, quantity_available, updated_at }]` (your hospital only).
`PATCH /api/v1/inventory/{itemId}` `{ "quantity_available": 20 }` → the upserted row, same shape.

`POST /api/v1/inventory/upload` (**multipart**, field `file`, a CSV **or a PDF**) → `{ "updated": 2, "skipped": [{ "line": 4, "reason": "unknown item 'Unicorn tears'" }] }`.
PDF uploads (detected by the `%PDF-` header or a `.pdf` name): the server extracts the text and, for each catalog item name it finds, takes the **first whole number after the name** as the new quantity (`1,650` works). A stock-count table with columns like Item | Category | Unit | Counted qty | Previous fits this rule. For PDFs, `skipped[].line` is the page number. An unreadable PDF returns 400. Example file: `samples/inventory-count-hospital-b.pdf`.
This endpoint is an addition to the contract. Columns are case-insensitive: `item` (catalog name, also `item_name`/`name`) or `item_id`, plus `quantity` (also `quantity_available`/`qty`). Each listed item is set to the given quantity; unlisted items are unchanged. Unknown items and bad quantities are skipped and reported, never created. The RAG store re-syncs in the background.

## Shortage watcher: suggested requests (addition to the contract)

An agent (`shortage-watcher`) compares each hospital's stock with a target level (the *par level*) every 30 s. When stock is short, it **drafts** a request for that hospital. It never sends one: a person confirms or dismisses it. These routes take role `requester` or `inventory_manager`, always for your own hospital.

Shortfall = par − stock − quantity already asked for in your hospital's OPEN requests. So a shortage that an open request already covers isn't suggested again.

`GET /api/v1/suggestions` (optional `?status=PENDING|CONFIRMED|DISMISSED|RESOLVED`, default `PENDING`):
```json
[{ "id": 3, "item": { "id": 3, "name": "N95 respirators", "category": "PPE", "unit": "masks" },
   "quantity_available": 100, "par_quantity": 200, "open_request_quantity": 0, "suggested_quantity": 100,
   "reason": "N95 respirators: 100 masks in stock, target 200. Suggest requesting 100 masks.",
   "status": "PENDING", "request_id": null, "created_at": "...", "updated_at": "..." }]
```

`POST /api/v1/suggestions/{id}/confirm` (201). The body is optional: `{ "quantity"?: int, "urgency"?: "NORMAL"|"SOS", "needed_by"?, "notes"? }`. The quantity defaults to `suggested_quantity`. This creates a real request, matched like `POST /requests` (takes 1–3 s):
`{ "suggestion_id": 3, "status": "CONFIRMED", "request": { …same shape as POST /requests… } }`. A second confirm gets 409.

`POST /api/v1/suggestions/{id}/dismiss` → `{ "suggestion_id": 3, "status": "DISMISSED" }`. It isn't suggested again until that item's stock changes.

The watcher also marks a pending suggestion `RESOLVED` by itself once stock or an open request covers the shortfall. Poll `GET /suggestions` with the other lists.

Par levels (role `inventory_manager`): `GET /api/v1/par-levels` → `[{ item, par_quantity, quantity_available }]`. `PUT /api/v1/par-levels/{item_id}` `{ "par_quantity": 500 }` sets your target, and the watcher reacts on its next cycle. This is a handy way to trigger a suggestion live in a demo.

## Accept advisor (addition to the contract)

`GET /api/v1/incoming-requests/{requestId}/advice` (role `inventory_manager`) → should my hospital accept this?
```json
{ "request_id": 3, "recommendation": "CONSIDER_DECLINING",
  "explanation": "I'd consider declining: filling it drops you from 60 to 20 bags, below your target of 50, and another hospital can cover it.",
  "reasons": ["Accepting leaves you 20 bags (target 50).", "1 other hospital(s) can also cover it."],
  "source": "ai",
  "facts": { "quantity": 40, "urgency": "NORMAL", "hours_left": 47.5, "my_stock": 60, "my_target": 50,
             "others_can_cover": 1, "competing_requests": 0, "signal": null } }
```
`recommendation` is one of `ACCEPT`, `CONSIDER_DECLINING`, `DECLINE` (not enough stock) or `NONE` (already answered or closed). Rules decide it. The LLM (OpenAI API) writes `explanation` (`source: "ai"`). If the LLM is unavailable, the explanation falls back to the joined rule reasons (`source: "rules"`). Answers are cached until the facts change, so polling is cheap. It can take 1–3 s the first time, so load it when a request is opened, not for the whole list.

## Outbreak alerts (addition to the contract)

The **outbreak scout** agent uses the OpenAI API with web search every 12 h to look for outbreaks or events near the hospitals. On a credible finding, it raises the affected items' targets for a while (`multiplier`, `expires_at`, with the source URLs). The shortage watcher then suggests requests sized to the raised target. Admins can also simulate alerts for demos.

`GET /api/v1/signals` (any logged-in user) → live alerts, for a dashboard banner:
```json
[{ "id": 2, "item": { "id": 3, "name": "N95 respirators" }, "multiplier": 1.2, "region": "near the network's hospitals",
   "summary": "New York State's measles outbreak has reached 352 cases ...", "sources": ["https://www.nbcnews.com/..."],
   "origin": "scout", "active": true, "expires_at": "...", "created_at": "..." }]
```
Admin: `POST /api/v1/admin/signals` `{ "item_id": 7, "multiplier": 3, "days": 7, "summary": "Flu surge (demo)" }` (201, simulate) · `POST /api/v1/admin/signals/{id}/end` · `POST /api/v1/admin/scout/run` (runs one scout cycle now, takes about 30–90 s, returns `{status, model, proposed, recorded}`).

## Agent activity feed (addition to the contract)

Every agent action produces one human-readable message: scout alerts and scans, watcher suggestions created and resolved, advice given, and admin alerts started or ended. The frontend reads them **like a queue**, polling with a cursor. There are no WebSockets.

`GET /api/v1/agent-events` (any logged-in user; optional `?after_id=<id>&limit=<1..200, default 50>`):
- **No `after_id`** returns the latest `limit` messages, oldest first, plus `last_id`. Use this to fill the feed on page load.
- **`after_id=<last_id>`** returns only messages newer than that, plus the new `last_id`. Poll every 5–10 s, keep appending, and send the returned `last_id` next time. An empty `events` list means nothing new (`last_id` stays the same).
- Scope: hospital users see network-wide messages (`hospital_id: null`, e.g. outbreak alerts) plus their own hospital's. Admin sees everything.
```json
{ "events": [
    { "id": 41, "agent": "scout", "kind": "signal_recorded", "hospital_id": null,
      "item": { "id": 3, "name": "N95 respirators" },
      "message": "Outbreak alert: New York's measles outbreak ... Raised N95 respirators targets x1.2 for 10 days.",
      "data": { "signal_id": 2, "multiplier": 1.2, "days": 10, "sources": ["https://..."] },
      "created_at": "..." },
    { "id": 42, "agent": "watcher", "kind": "suggestion_created", "hospital_id": "hospital-a",
      "item": { "id": 3, "name": "N95 respirators" },
      "message": "New suggestion: N95 respirators: 100 masks in stock, target 240 (raised x1.2 ...). Suggest requesting 140 masks.",
      "data": { "suggested_quantity": 140, "stock": 100, "target": 240 }, "created_at": "..." } ],
  "last_id": 42 }
```

| agent | kind | when |
|---|---|---|
| `scout` | `scan_completed` | every scout run, including "nothing found" |
| `scout` | `signal_recorded` | the scout raised an item's targets (`data.sources` has the links) |
| `watcher` | `suggestion_created` | a new suggested request for a hospital |
| `watcher` | `suggestion_resolved` | a suggestion closed by itself (restocked or covered) |
| `advisor` | `advice_given` | first advice for a request in a given situation (`data.recommendation`, `data.source`) |
| `admin` | `signal_recorded` / `signal_ended` | an admin simulated or ended an alert |

## Admin (role `admin`)

- `GET /api/v1/admin/overview` → `{ hospitals, inventory (each with hospital_id), requests, request_targets }`. This is the full picture.
- `GET /api/v1/requests/{id}` works for any request.
- `POST /api/v1/admin/rag-sync` re-embeds every hospital's current central inventory into its RAG store. This happens automatically after each inventory PATCH. The hospital-db images already ship the seed inventory's embeddings, so you only need it if a RAG service was down during a PATCH.

## How matching works (backend detail)

1. The backend finds hospitals within `MATCH_RADIUS_KM` (default 50 km) of the requester.
2. It queries each one's RAG service with `item name + original_request_text + notes`.
3. For every hit, it reads `inventory_id` and validates it against central Postgres: the row belongs to that hospital, has the same `item_id`, and `quantity_available >= quantity`.
4. It keeps the best valid hit per hospital as one `request_targets` row.

RAG only suggests candidates. Postgres decides whether a match is valid. If one hospital's RAG service is down, that hospital is skipped and the others are still matched.
