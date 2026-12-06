<div align="center">

# Synqra

**Nearby hospitals find and share critical supplies in seconds, with AI agents that see shortages coming.**

![Python](https://img.shields.io/badge/Python-3.11-3776AB?logo=python&logoColor=white)
![FastAPI](https://img.shields.io/badge/FastAPI-009688?logo=fastapi&logoColor=white)
![React](https://img.shields.io/badge/React_19-20232A?logo=react&logoColor=61DAFB)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL_16_+_pgvector-4169E1?logo=postgresql&logoColor=white)
![LlamaIndex](https://img.shields.io/badge/LlamaIndex-RAG-7B3FE4)
![OpenAI](https://img.shields.io/badge/OpenAI_API-412991?logo=openai&logoColor=white)
![Kubernetes](https://img.shields.io/badge/Kubernetes-326CE5?logo=kubernetes&logoColor=white)
![AWS EKS](https://img.shields.io/badge/AWS-EKS_Auto_Mode-FF9900?logo=amazonwebservices&logoColor=white)

[How it works](#how-it-works) · [Agents](#meet-the-agents) · [Architecture](#architecture) · [Quick start](#quick-start) · [Deploy](#deploy-on-aws-eks) · [API](#api)

</div>

---

## The problem

When a hospital runs out of something critical, like N95 respirators during an outbreak, the hospital down the road often has plenty. Nobody can see it. Staff find supplies through phone calls and spreadsheets, and patients wait.

## The solution

Synqra connects nearby hospitals into one supply network:

- 🔎 **Ask in plain words.** A requester posts one item. Each nearby hospital's own RAG service searches its inventory **by meaning**, so "N95 respirator" finds stock labelled differently.
- ✅ **The database decides.** Central Postgres checks every match: same item, enough real stock. RAG suggests, Postgres decides.
- ⚡ **First accept wins.** Accepting is one row-locked transaction. Stock moves exactly once, even when two hospitals click at the same moment.
- 🤖 **Agents see it coming.** Three AI agents spot outbreaks, flag shortages and advise on accepting. **Agents propose, humans decide.**
- 🛡️ **Isolated per hospital.** Every hospital's search service and vector database run in their own Kubernetes namespace.

Built in 24 hours by a team of two.

---

## How it works

```mermaid
sequenceDiagram
    autonumber
    actor A as Hospital A (requester)
    participant API as backend-api
    participant RAG as RAG service ×3<br/>(one per hospital)
    participant DB as Central Postgres
    actor B as Hospital B (manager)

    A->>API: POST /requests  "N95 respirators ×100, SOS"
    API->>DB: hospitals within 50 km
    par each nearby hospital
        API->>RAG: POST /query (semantic search)
        RAG-->>API: matching inventory ids
    end
    API->>DB: same item? enough stock?
    API-->>A: matched to B and C
    B->>API: GET /incoming-requests/{id}/advice
    API-->>B: Analytical Amy: "Safe to accept"
    B->>API: POST /incoming-requests/{id}/accept
    API->>DB: lock rows, deduct stock, close other targets
    API-->>A: ACCEPTED by Hospital B
```

1. **Request.** A requester posts one item from the catalog, with a quantity, an SOS flag, a deadline and notes.
2. **Nearby hospitals.** backend-api finds hospitals within 50 km.
3. **RAG suggests.** It calls each nearby hospital's RAG service in parallel. Each inventory row is embedded as its own chunk with Voyage AI and stored in that hospital's pgvector database. Results carry an `inventory_id`.
4. **Postgres decides.** Each hit must belong to that hospital, be the same item and have enough stock. RAG quantities are never trusted. If one hospital's RAG service is down, the others are still matched.
5. **First accept wins.** One transaction locks the request, the target and the inventory row, deducts stock and closes the other targets. A second concurrent accept gets `409`.

The frontend polls every 5–10 s; there are no WebSockets to keep alive.

---

## Meet the agents

| | Agent | What it does | Runs as |
|---|---|---|---|
| 🕵️ | **Paranoid Pete** (outbreak scout) | Uses the OpenAI API with web search to find outbreaks near the hospitals, then raises the affected items' stock targets for a few days. Every signal must cite a source URL. | Own Deployment, `python -m app.scout` |
| 📦 | **Stockroom Sam** (shortage watcher) | Compares stock with targets (raised by Pete's alerts) and drafts requests before stock runs out. Pure SQL rules, no LLM. | Own Deployment, `python -m app.watcher` |
| 📊 | **Analytical Amy** (accept advisor) | Tells a hospital whether accepting is safe: stock left vs target, SOS deadline, whether others can cover, competing requests, live alerts. Rules decide; the LLM explains in one or two sentences. | Inside backend-api, `GET …/advice` |

The agents coordinate **through central Postgres**, not by calling each other, and every action lands in a human-readable activity feed (`GET /api/v1/agent-events`). Without an `OPENAI_API_KEY` the system still works: Amy falls back to rule text and Pete stays off.

---

## Architecture

![Synqra architecture on AWS](docs/architecture/equilibrium-aws.png)

<sub>Editable version: [`docs/architecture/equilibrium-aws.drawio`](docs/architecture/equilibrium-aws.drawio) (opens in draw.io, or import into Lucidchart).</sub>

Every component is its own microservice:

| Service | What it does | Code |
|---|---|---|
| **website** ×2 | Synqra UI: React 19 + TypeScript + TanStack Query, built with Vite, served by nginx, which proxies `/api` | `website/` |
| **backend-api** | The only service the UI talks to: JWT auth, catalog, inventory, requests, matching, accept/reject, agents, activity feed | `backend-api/` |
| **postgres-central** | Source of truth for hospitals, users, items, inventory, requests and the agents' tables | `postgres:16` |
| **rag-service** ×3 | One per hospital: FastAPI + LlamaIndex + Voyage AI embeddings. Answers "which of my inventory rows match this request?" | `rag-service/` |
| **pg-hospital** ×3 | Each hospital's pgvector database, shipped as an image pre-loaded with its embeddings, so deploys are reproducible | `hospital-db/` |
| **shortage-watcher**, **outbreak-scout** | The agents, run from the backend-api image with different entry points | `backend-api/app/` |

**Self-healing:** every service is a Kubernetes Deployment with liveness and readiness probes, so a crashed pod is replaced automatically. Matching skips a hospital whose RAG service is down instead of failing.

**Data isolation:** each hospital lives in its own namespace. NetworkPolicies ([`k8s/06-network-policies.yaml`](k8s/06-network-policies.yaml)) allow only the `central` namespace to reach a hospital's RAG service, and only that RAG service to reach its own database.

---

## Tech stack

| Layer | Tools |
|---|---|
| **AI** | OpenAI API (Responses API + web search), LlamaIndex, Voyage AI embeddings, pgvector |
| **Backend** | Python, FastAPI, asyncpg, PostgreSQL 16, pypdf (PDF inventory upload) |
| **Frontend** | React 19, TypeScript, Vite, TanStack Query, React Router, MSW mocks |
| **Infra** | Docker, Kubernetes, Amazon EKS Auto Mode, Network Load Balancer, EBS gp3, Docker Hub |

---

## Quick start

Requirements: Docker. Copy the templates and fill in your keys:

```bash
cp rag-service/.env.example rag-service/.env    # VOYAGE_API_KEY, SERVICE_API_KEY
cp backend-api/.env.example backend-api/.env    # OPENAI_API_KEY is optional
```

```bash
scripts/local-stack.sh build     # build images one at a time (incl. the 3 hospital databases)
scripts/local-stack.sh up        # website http://localhost:3000 · API http://localhost:8000/docs
scripts/local-stack.sh scout     # optional: start Paranoid Pete
scripts/local-stack.sh reset     # reseed the demo data
scripts/local-stack.sh down
```

**Demo logins** (password `equilibrium-demo`):

| User | Sees |
|---|---|
| `hospital-a-manager`, `hospital-b-manager`, `hospital-c-manager` | Full hospital UI: requests, incoming, inventory, map, agents |
| `hospital-a-requester` (and b, c) | Request portal only |
| `admin` | Network overview, outbreak simulation |

---

## Deploy on AWS EKS

Runs on **EKS Auto Mode** in us-east-2. The images on Docker Hub (`elnimo9/*`) contain no secrets.

1. **Images:** build locally, push to Docker Hub.
2. **Cluster:** create it in the EKS console (Auto Mode, default VPC).
3. **From AWS CloudShell, in order:**
   - [`scripts/eks-cloudshell-hospitals.sh`](scripts/eks-cloudshell-hospitals.sh): storage class, the 3 hospitals, network policies
   - [`scripts/eks-cloudshell-central.sh`](scripts/eks-cloudshell-central.sh): central Postgres + backend-api, end-to-end test
   - [`scripts/eks-cloudshell-agents.sh`](scripts/eks-cloudshell-agents.sh): OpenAI key secret, the watcher and scout
   - [`scripts/eks-cloudshell-prod.sh`](scripts/eks-cloudshell-prod.sh): website ×2 behind a public Network Load Balancer

Secrets are generated in CloudShell and stored as Kubernetes Secrets, never in this repo. Only the website is public; everything else is `ClusterIP`.

### Pause and resume

```bash
# pause: scale everything to zero (EKS Auto Mode then removes the nodes)
for ns in hospital-a hospital-b hospital-c central; do kubectl -n $ns scale deploy --all --replicas=0; done

# resume: scale back up (~5 min for nodes to boot)
for ns in hospital-a hospital-b hospital-c central; do kubectl -n $ns scale deploy --all --replicas=1; done
kubectl -n central scale deploy/website --replicas=2
```

---

## API

Interactive OpenAPI docs are served at `/docs` on backend-api. All errors are `{"detail": "..."}`.

| Area | Endpoints |
|---|---|
| Auth | `POST /auth/login` → `{token, user}`, then `Authorization: Bearer <token>` |
| Requests | `POST /api/v1/requests` · `GET /api/v1/requests/mine` · `POST /api/v1/requests/{id}/cancel` |
| Incoming | `GET /api/v1/incoming-requests` · `POST …/{id}/accept` · `POST …/{id}/reject` · `GET …/{id}/advice` |
| Inventory | `GET /api/v1/inventory` · `PATCH /api/v1/inventory/{item_id}` · `POST /api/v1/inventory/upload` (CSV or PDF) |
| Agents | `GET /api/v1/suggestions` (+ confirm / dismiss) · `GET /api/v1/signals` · `GET /api/v1/agent-events?after_id=` |
| Admin | `GET /api/v1/admin/overview` · `POST /api/v1/admin/signals` · `POST /api/v1/admin/scout/run` |

---

## Repository layout

```
backend-api/      FastAPI backend and the agents
  app/api.py        all /api/v1 routes
  app/matching.py   RAG + SQL matching, inventory → RAG sync
  app/watcher.py    Stockroom Sam (shortage watcher)
  app/scout.py      Paranoid Pete (outbreak scout)
  app/advisor.py    Analytical Amy (accept advisor)
  app/llm.py        shared OpenAI helper
rag-service/      per-hospital RAG service (LlamaIndex + pgvector + Voyage AI)
hospital-db/      per-hospital pgvector image + SQL snapshots of the embeddings
website/          Synqra UI (React + Vite, nginx)
k8s/              Kubernetes manifests: namespaces, hospitals, central, network policies, website
scripts/          local stack, image builds, manifest rendering, EKS CloudShell runbooks
docs/             architecture diagram (PNG, draw.io, HTML)
sample-data/      example CSV inventories
samples/          example PDF inventory count
```

---

## Security

- **No secrets in the repo or the images.** Keys live in gitignored `.env` files locally and in Kubernetes Secrets on EKS.
- **Scoped by hospital.** Every query is filtered by the hospital in the user's JWT; another hospital's request returns `404`.
- **Demo accounts share a known password.** For demos only.
- NetworkPolicy enforcement on EKS requires turning on network policy support in the cluster; it is not enabled in the current deployment.
