# Equilibrium

Hospitals share scarce supplies with nearby hospitals. A hospital posts a request for one item.
The backend finds nearby hospitals whose inventory matches, using each hospital's own search
service plus a check against the central database. The first hospital to accept fills the request,
and its stock is deducted. Three AI agents work alongside: one suggests requests before stock runs
out, one watches the news for outbreaks, and one advises managers on whether to accept.

**Agents propose, humans decide:** no agent sends a request, moves stock or accepts anything by itself.

Built for a 24-hour hackathon by a team of two. The backend, infrastructure, and Synqra frontend are
in this repo. The frontend is implemented against [`backend-api/API.md`](backend-api/API.md).

---

## Architecture

```
                            ┌──────────────── central namespace ────────────────┐
 browser / frontend ──────► │  backend-api (FastAPI)  ◄──►  central Postgres     │
   (REST, polling)          │    • auth, requests, accept/reject, inventory      │
                            │    • matching: RAG suggests, Postgres decides      │
                            │    • accept advisor (Claude)                        │
                            │  shortage-watcher (agent)  ──► central Postgres    │
                            │  outbreak-scout (agent, Claude + web search)       │
                            └───────────────┬───────────────────────────────────┘
                                            │ HTTP + X-API-Key (only central may call)
          ┌─────────────────────────────────┼─────────────────────────────────┐
          ▼                                 ▼                                 ▼
 ┌─ hospital-a namespace ─┐     ┌─ hospital-b namespace ─┐     ┌─ hospital-c namespace ─┐
 │ rag-service (FastAPI)  │     │ rag-service            │     │ rag-service            │
 │   + pgvector database  │     │   + pgvector database  │     │   + pgvector database  │
 └────────────────────────┘     └────────────────────────┘     └────────────────────────┘
```

| Component | What it does | Code |
|---|---|---|
| **backend-api** | The only service the frontend talks to: auth (JWT), catalog, inventory, requests, matching, accept/reject, agent endpoints, activity feed | `backend-api/` |
| **central Postgres** | Source of truth for hospitals, users, items, inventory, requests, request targets and the agents' tables | `postgres:16` |
| **rag-service** ×3 | One per hospital, each with its own pgvector database. Answers "which of my inventory rows match this request text?" using Voyage embeddings | `rag-service/` |
| **hospital-db** ×3 | Each hospital's pgvector database as an image, pre-loaded with its inventory embeddings, so deployments are reproducible without re-embedding | `hospital-db/` |
| **shortage-watcher** | Agent: stock below target → drafts a suggested request (no LLM) | `backend-api/app/watcher.py` |
| **outbreak-scout** | Agent: Claude + web search finds outbreaks near the hospitals → temporarily raises stock targets | `backend-api/app/scout.py` |
| **accept advisor** | Agent inside backend-api: should this hospital accept this request? Rules decide, Claude explains | `backend-api/app/advisor.py` |
| **website** | Synqra hospital UI (React + TypeScript, Vite static build, nginx API proxy) | `website/` |

All agents run from the **backend-api image**: one image, several entry points (`python -m app.watcher`, `python -m app.scout`).

---

## How it works

### 1. A request, end to end
1. **Request.** A hospital user posts `POST /api/v1/requests` with an item from the catalog, a quantity, an SOS flag, a deadline and notes.
2. **Nearby hospitals.** backend-api finds hospitals within 50 km (haversine on their coordinates).
3. **RAG suggests.** For each nearby hospital it calls that hospital's `rag-service /query` with the item name plus the request text. Each result carries an `inventory_id`.
4. **Postgres decides.** Each hit is checked against central Postgres: it belongs to that hospital, it's the same item, and `quantity_available ≥ quantity`. RAG quantities are never trusted. The best valid hit per hospital becomes a `request_targets` row. If one hospital's RAG service is down, that hospital is skipped and the others are still matched.
5. **Incoming.** Target hospitals see it in `GET /api/v1/incoming-requests` (SOS first), with distance and their own live stock.
6. **First accept wins.** `POST …/accept` runs in one transaction: it locks the request, the target and the inventory row, re-checks stock, deducts it, marks the request ACCEPTED and closes the other targets. A concurrent second accept gets 409.
7. **Requester sees the result.** "Accepted by Riverside Medical" appears in `GET /api/v1/requests/mine`.

There are no WebSockets: the frontend polls every 5–10 s.

### 2. The agents
Agents coordinate **through central Postgres**, not by calling each other. Each reads some tables and writes others:

| Agent | Reads | Writes | Runs |
|---|---|---|---|
| **outbreak-scout** | hospitals, items | `demand_signals` (item × multiplier, expiry, source URLs) | every 12 h, or admin "run now" |
| **shortage-watcher** | inventory, `par_levels`, `demand_signals`, open requests | `suggestions` | every 30 s |
| **accept advisor** | request targets, inventory, par levels, signals | — (answers `GET …/advice`) | on demand |

- **Effective target** = par level × the strongest live outbreak multiplier. The scout finding a measles outbreak raises N95 targets ×1.2. The watcher then suggests bigger N95 orders, and the advisor factors it in.
- **Suggestions** need a human: *confirm* turns one into a real request (matched like any other), *dismiss* hides it until stock changes.
- **The advisor's recommendation** (ACCEPT / CONSIDER_DECLINING / DECLINE) comes from rules: stock left vs target, SOS deadline, whether other hospitals can cover it, competing requests, live alerts. Claude only writes the explanation, and template text is used if Claude is unavailable.
- **The scout's output is validated before use:** known item, multiplier 1.1–3.0, 1–14 days, at least one source URL.

### 3. Agent activity feed
Every agent action writes one human-readable message to `agent_events`. The frontend reads it as a queue:
`GET /api/v1/agent-events?after_id=<last_id>` returns only new messages plus the next cursor. Hospitals see network-wide alerts plus their own messages.

### 4. Data isolation
- Each hospital's search service and vector database live in **their own namespace**.
- NetworkPolicies (`k8s/06-network-policies.yaml`) allow only the `central` namespace to reach a hospital's RAG service, and only that RAG service to reach its own database.
- Note: on EKS, enforcement requires turning on network policy support. It isn't enabled in the current deployment.

---

## Repository layout

```
backend-api/          FastAPI backend + the three agents
  app/api.py            all /api/v1 routes
  app/auth.py           login, JWT, role checks
  app/db.py             schema (created on startup) + pool
  app/seed.py           demo data: 3 hospitals, 7 users, 8 items, inventory, par levels, 3 requests (fixed ids)
  app/matching.py       RAG + SQL matching, inventory → RAG sync
  app/watcher.py        shortage watcher agent
  app/scout.py          outbreak scout agent (Claude + web search)
  app/advisor.py        accept advisor
  app/llm.py            shared Claude helper (Anthropic SDK)
  app/events.py         agent activity feed writer
  API.md                frontend API contract (all endpoints)
rag-service/          per-hospital search service (LlamaIndex + pgvector + Voyage)
hospital-db/          per-hospital pgvector image + committed SQL snapshots of the embeddings
website/              small hospital UI (Next.js static export served by nginx)
k8s/                  Kubernetes manifests (namespaces, hospitals, central Postgres, backend, network policies, website)
k8s/eks/              EKS-only extras (Auto Mode storage class)
scripts/
  local-stack.sh        run everything locally in Docker (up | down | build | reset | scout | status)
  build-hospital-db.sh  regenerate / build the hospital-db images
  render-k8s.sh         fill k8s manifests with real secrets into gitignored k8s/rendered/
  eks-cloudshell-*.sh   the paste-in blocks used to deploy on EKS from AWS CloudShell
config/               local hospital registry (RAG URLs for the local stack)
sample-data/          example CSV inventories
DEPLOY.md             alternative deployment: k3s on 2 EC2 instances
CLAUDE.md             working notes / decisions log
```

---

## Running locally

Requirements: Docker. Put keys in `rag-service/.env` (`VOYAGE_API_KEY`, `SERVICE_API_KEY`, …) and `backend-api/.env` (see the `.env.example` files). `ANTHROPIC_API_KEY` is optional; without it the advisor uses rule text and the scout is off.

```bash
scripts/local-stack.sh build     # build images (one at a time; includes the 3 hospital-db images)
scripts/local-stack.sh up        # API http://localhost:8000 (Swagger at /docs), website http://localhost:3000
scripts/local-stack.sh reset     # reseed the central database
scripts/local-stack.sh scout     # optional: start the outbreak scout (~$0.20 per run)
scripts/local-stack.sh down
```

Demo logins (password `equilibrium-demo`): `hospital-a-manager`, `hospital-b-manager`, `hospital-c-manager` (full hospital UI), `hospital-a-requester` etc. (requests only), `admin`.

---

## Deployment (AWS EKS)

Currently deployed on **EKS Auto Mode** in us-east-2. Images are public on Docker Hub (`elnimo9/backend-api`, `elnimo9/rag-service`, `elnimo9/hospital-db:hospital-{a,b,c}`) and contain no secrets.

1. **Images:** build locally, then push to Docker Hub.
2. **Cluster:** create it in the EKS console (Quick configuration, Auto Mode, default VPC).
3. **AWS CloudShell, in order:**
   - `scripts/eks-cloudshell-hospitals.sh`: storage class, the 3 hospitals, network policies, search test
   - `scripts/eks-cloudshell-central.sh`: central Postgres + backend-api, end-to-end API test
   - `scripts/eks-cloudshell-agents.sh`: Anthropic key secret, watcher + scout, agent test

   Secrets are generated inside CloudShell (`~/eq-secrets.env`) and stored as Kubernetes Secrets. None are in this repo.
   - `scripts/eks-cloudshell-prod.sh`: website ×2 behind a public Network Load Balancer, pinned image digests
4. **Updating code:** rebuild → push → `kubectl -n central rollout restart deploy/<name>`.

Only the website is public (through the NLB); the backend, RAG services and databases are `ClusterIP`.
**Pause / resume / cost / teardown:** [`OPERATIONS.md`](OPERATIONS.md). The cluster is currently ⏸️ paused.
Alternative without EKS: [`DEPLOY.md`](DEPLOY.md) (k3s on two EC2 instances).

---

## API

Full contract: [`backend-api/API.md`](backend-api/API.md). All errors are `{"detail": "..."}`. Highlights:

| | |
|---|---|
| Auth | `POST /auth/login` → `{token, user}`, then `Authorization: Bearer <token>` |
| Requests | `POST /api/v1/requests`, `GET /api/v1/requests/mine`, `POST /api/v1/requests/{id}/cancel` |
| Incoming | `GET /api/v1/incoming-requests`, `POST …/{id}/accept`, `POST …/{id}/reject`, `GET …/{id}/advice` |
| Inventory | `GET /api/v1/inventory`, `PATCH /api/v1/inventory/{item_id}`, `POST /api/v1/inventory/upload` (CSV) |
| Agents | `GET /api/v1/suggestions` (+ confirm / dismiss), `GET /api/v1/signals`, `GET /api/v1/agent-events?after_id=` |
| Admin | `GET /api/v1/admin/overview`, `POST /api/v1/admin/signals`, `POST /api/v1/admin/scout/run` |

---

## Security notes
- **No secrets in the repo or the images.** Real keys live only in gitignored `.env` files locally, and in Kubernetes Secrets on EKS.
- **Demo accounts share a known password** (`equilibrium-demo`): demo use only.
- **API protection** is JWT auth plus a load-balancer IP allowlist. Hospital data access is scoped by the token's hospital, server-side.
