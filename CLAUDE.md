# Equilibrium

Hospitals centrally coordinate asset surplus/deficit: a match triggers a transaction request
(human-approved on each side), unmatched surplus falls back to donation. Hackathon project,
hospitals-only for the demo (3 simulated hospitals).

## Constraints

- Team of 2 (user = backend/infra), 24-hour build window.
- AWS budget: $140 (plenty — two t3.medium/large nodes running continuously for a week is ~$28).
- Keep per-feature scope small; cut per-hospital DB isolation / multi-node resilience demo first if time runs short, not the human-approval flow or the flu/malaria simulation toggle.

## Architecture

- **Per-hospital RAG service** — one codebase, deployed 3x (different `HOSPITAL_ID`/`PGHOST`/`SERVICE_API_KEY` env vars). Each hospital's raw data never leaves its own service; only query results (text + score + metadata) cross the boundary over HTTP.
- **Central agents** (`agents-service/`) — four roles, one codebase, choreographed through central Postgres rather than a supervisor calling sub-agents: each agent polls for the state it cares about, processes it, writes the next state, and moves on. No agent calls another agent directly, so no single agent is a point of failure for the pipeline. Signal agent (LangGraph + Tavily search + Claude, writes `demand_signals`), Analysis agent (plain polling loop — mostly arithmetic, not worth a reasoning chain — reads each hospital's `/assets` + active signals, writes `hospital_asset_status`), Transaction agent (LangGraph graph with the Postgres checkpointer: gather candidates from other hospitals' `/query` → LLM decides best match → writes `pending_approval` transaction; checkpointed per-deficit `thread_id` so a crash mid-match resumes instead of restarting), Orchestrator (watchdog, not a router — expires stale `pending_approval` transactions and stale unmatched deficits to donation, records a `pipeline_health` snapshot).
- **Website** — Next.js. Hospital dashboard (upload, view own assets, approve/reject). Admin dashboard (cross-hospital match visualization, simulation toggle). Talks only to a thin FastAPI layer — never touches RAG/agent internals directly.
- **Deployment** — k3s (matches local dev and the real AWS target: 2 EC2 nodes joined as one k3s cluster, not two independently-managed VMs — gives a node-kill resilience demo, not just pod-kill).

## RAG service (`rag-service/`)

- FastAPI + LlamaIndex (`PGVectorStore` + `VoyageEmbedding`) + `pypdf`. LlamaIndex owns the embedding/storage/retrieval plumbing; hand-written parts are the API layer, auth, and file-to-`Document` extraction.
- Endpoints: `GET /health`, `POST /ingest` (file upload), `POST /query` (similarity search), `GET /assets` (list everything stored — added for the Analysis agent, which needs full inventory, not a similarity match; implemented as a generic high-`top_k` retrieval since the retriever interface has no native "list all"). All but `/health` require an `X-API-Key` header matching `SERVICE_API_KEY`.
- CSV rows get structured `quantity`/`unit`/`category` metadata parsed out alongside the embedding — vector similarity alone can't confirm a surplus quantity actually covers a deficit, so the central agent needs this as a deterministic field, not just a similarity score.
- One Postgres+pgvector instance per hospital; table name is derived from `HOSPITAL_ID`.
- Env vars: see `.env.example` (`HOSPITAL_ID`, `PGHOST/PGPORT/PGDATABASE/PGUSER/PGPASSWORD`, `VOYAGE_API_KEY`, `EMBED_MODEL`, `EMBED_DIM`, `SERVICE_API_KEY`).
- Local dev: `docker compose up -d db` (brings up `pgvector/pgvector:pg16` only), then run the service against it.
- Validated so far (no live DB/API key used): `pip install -r requirements.txt` resolves (note: had to add `voyageai` explicitly, `llama-index-embeddings-voyageai` doesn't pull it in), all modules compile, CSV extraction logic verified against a sample row. Not yet tested: live `/ingest` + `/query` round trip against a running Postgres with a real Voyage key.

## Agents (`agents-service/`)

- One codebase, role picked by `AGENT_ROLE` env var (`signal` | `analysis` | `transaction` | `orchestrator`) — same "one image, N deployments" pattern as the RAG service, so each role is its own independently-crashable k8s Deployment.
- Central Postgres (separate from the hospitals' own pgvector instances) holds `demand_signals`, `hospital_asset_status`, `transactions`, `pipeline_health` — schema auto-created on first connection (`app/common/db.py`).
- Hospital registry and par levels are static JSON config (`config/hospitals.json`, `config/par_levels.json`), not DB tables — simplest thing that works for a fixed 3-hospital demo.
- Manual outbreak override (for live-demo control instead of depending on real news existing on stage) isn't built yet — it's a straight insert into `demand_signals`, meant to be exposed by the backend API layer (task #3), not by the signal agent itself.
- Requires `ANTHROPIC_API_KEY` (signal + transaction agents' LLM calls) and `TAVILY_API_KEY` (signal agent's search tool), in addition to the `SERVICE_API_KEY`/`CENTRAL_DATABASE_URL` already in `.env.example`.
- Validated so far (no live DB/API keys used): `pip install -r requirements.txt` resolves, all modules compile, every import path (`langchain_anthropic`, `langchain_community.tools.tavily_search`, `langgraph.prebuilt`, `langgraph.checkpoint.postgres.aio`) resolves, config loading works, the deterministic surplus/deficit classifier is correct on sample inputs, and the transaction agent's `StateGraph` compiles with the expected node wiring. Not yet tested: a live cycle against a running central Postgres with real Anthropic/Tavily keys. Note: `TavilySearchResults` from `langchain_community` emits a deprecation warning (it's being sunset in favor of a standalone `langchain-tavily` package) — still functional, worth swapping later if time allows, not blocking for the hackathon.

## Website (`website/`)

Next.js 16 (App Router, TypeScript, Tailwind v4, scaffolded via `create-next-app`) — deliberately built as a client-rendered SPA, not using Server Components for data: the JWT lives in `localStorage` (not a cookie), so the browser calls `backend-api` directly rather than a server-side proxy. That ruled out the newer Server-Component-plus-`cookies()` auth pattern Next's own docs now push for — a reasonable tradeoff for a 24h build, not an oversight.

- `lib/api.ts` — typed fetch wrapper (`ApiError` on non-2xx), one function per backend-api route.
- `lib/auth.tsx` — `AuthProvider`/`useAuth`, persists `{token, role, hospitalId}` to `localStorage`.
- `components/ProtectedRoute.tsx` — client-side guard; wrong/missing role redirects to `/login`.
- `components/StatusBadge.tsx`, `components/StatTile.tsx` — built via the `dataviz` skill. The admin overview has counts and itemized statuses, not time-series data, so the skill's own guidance ("sometimes the answer is not a chart") led to stat tiles + tables rather than inventing a bar/line chart for data that doesn't have that shape. Status badges use the skill's reserved status palette (good/warning/serious/critical) and always pair color with an icon + text label, never color alone (per the skill's non-negotiables).
- Pages: `/login`, `/hospital` (upload, status table, transaction approve/reject — two-sided approval, matching the backend), `/admin` (stat tiles, outbreak-simulation form, cross-hospital asset/transaction tables). `/` just redirects based on stored role.
- `NEXT_PUBLIC_API_BASE_URL` points at backend-api; it's inlined into the client bundle at build time (Next's `NEXT_PUBLIC_*` convention), so the Docker image must be rebuilt if that URL changes — see the `ARG`/`ENV` in `Dockerfile`.
- Required backend-api change made alongside this: added CORS middleware (`ALLOWED_ORIGINS` env var) — without it the browser blocks every request from the website regardless of auth, since nothing had declared the website's origin as allowed.
- Validated: `tsc --noEmit` clean, `next lint` clean (after three `eslint-disable` lines for `react-hooks/set-state-in-effect`, a newer stricter rule that flags even legitimate fetch-on-mount/localStorage-on-mount patterns — each is commented with why it's a deliberate, one-time load rather than the cascading-render case the rule guards against), `next build` succeeds and prerenders all 5 routes, and a production boot (`next start`) was smoke-tested — `/` and `/login` both return 200. Not yet tested: anything against a live backend-api (no Docker yet), so the actual login flow / data tables are unverified end-to-end.
- Nested `.git` that `create-next-app` auto-initializes was removed — this project isn't a git repo yet, and a nested one would have conflicted.
- No k8s manifest yet for this service (deferred from task #5, written before this existed) — needs a Deployment/Service plus a decision on Ingress/domain before `kubectl apply`.

## Backend API (`backend-api/`)

The only thing the website talks to — it never touches RAG or agent internals directly.

- Auth: `POST /auth/login` `{username, password}` → `{token, role, hospital_id}`. Our own JWT (`PyJWT` + `bcrypt`), not a third-party IdP — not worth integrating Clerk/NextAuth for 4 fixed demo accounts. Accounts live in `config/users.json` (3 hospitals + 1 admin, all sharing the password `equilibrium-demo` so there's one thing to remember on stage). Send the token back as `Authorization: Bearer <token>`.
- Hospital routes (`require_hospital`, scoped to the caller's own `hospital_id` — a hospital can never act as another hospital):
  - `POST /hospitals/me/assets/upload` — multipart file, proxies to that hospital's own RAG `/ingest`.
  - `GET /hospitals/me/assets` — proxies to that hospital's RAG `/assets` (raw inventory as ingested).
  - `GET /hospitals/me/status` — reads `hospital_asset_status` from central Postgres (classified surplus/deficit/ok).
  - `GET /hospitals/me/transactions` — transactions where this hospital is either side.
  - `POST /hospitals/me/transactions/{id}/approve` — records this hospital's sign-off (`approved_by_from` or `approved_by_to` depending on which side they are); only flips to `settled` once **both** sides have approved — "human in each hospital approves it" means both parties, not just one click.
  - `POST /hospitals/me/transactions/{id}/reject` — either party can kill it, status → `rejected`.
- Admin routes (`require_admin`):
  - `GET /admin/hospitals` — hospital registry for the map/overview UI.
  - `GET /admin/overview` — all asset statuses + all transactions + latest `pipeline_health` snapshot, for the cross-hospital visualization.
  - `POST /admin/simulate-outbreak` `{category, region, demand_multiplier, source}` — the manual override for live-demo control; writes straight into `demand_signals`, same table the signal agent writes to, so the Analysis agent can't tell the difference.
- `GET /health` for the k8s liveness probe.
- Schema note: `transactions` gained `approved_by_from`/`approved_by_to` columns (added in both `agents-service/app/common/db.py` and here — the two services share one central Postgres but each runs its own idempotent schema-init, so they're kept in sync by hand, not a shared migration).
- Validated: `pip install` resolves, all modules compile, and the auth/role-scoping logic was exercised end-to-end with FastAPI's `TestClient` (no DB needed for this part) — login success/failure, hospital token blocked from admin routes (403), admin token blocked from hospital routes (403), missing/malformed bearer token rejected cleanly (401). Not yet tested: the DB-backed routes (status/transactions/overview) against a live central Postgres, and the RAG-proxying routes against a live hospital RAG service.
- Known loose end: local docker-compose files are currently per-service (RAG service has one, agents-service has one); there's no single compose file yet that wires all three services to one shared central Postgres for full local integration testing. Worth doing once Docker is installed, before writing k8s manifests — in k8s this is moot since it's naturally one Postgres Service regardless.

## k8s manifests (`k8s/`)

Plain manifests, no Helm/kustomize/agent-framework — considered kagent, LangGraph Platform, and Dapr Agents, but our agents are four fixed roles polling Postgres/HTTP with no dynamic discovery or inter-agent protocol, so a substrate would mostly re-provide what a bare Deployment + liveness probe already gives for free, at the cost of learning a new object model this late. Applied in numeric file order:

- `00-namespaces.yaml` — `hospital-a`, `hospital-b`, `hospital-c`, `central`. Per-hospital namespaces make the data-isolation claim structural, not conventional.
- `01-central-secrets-config.yaml` — `central-secrets` Secret (placeholder values, `CHANGE_ME_*`, not real) and the `hospital-registry` ConfigMap: an override of `hospitals.json` with fully-qualified cluster DNS names (`rag-hospital-a.hospital-a.svc.cluster.local`), since short names only resolve within the same namespace and agents-service/backend-api live in `central` while each hospital's RAG lives in its own namespace. Mounted over the image's baked-in `config/hospitals.json` via `subPath` — no code or image changes needed for this to work differently in k8s vs. local dev.
- `02-hospital-{a,b,c}.yaml` — per hospital: Secret, Postgres+pgvector Deployment/PVC/Service, RAG service Deployment/Service (liveness+readiness probes on `/health`).
- `03-central-postgres.yaml` — the shared Postgres for agents-service + backend-api.
- `04-agents.yaml` — the four agent Deployments, env vars trimmed to what each role's code actually reads (only signal+transaction need `ANTHROPIC_API_KEY`; only signal needs `TAVILY_API_KEY`). No Services — none of them take inbound traffic.
- `05-backend-api.yaml` — Deployment + Service, liveness probe on `/health`.
- `06-network-policies.yaml` — default-deny ingress per hospital namespace, then explicit allows for same-namespace RAG↔its-own-Postgres and `central`-namespace↔RAG-on-port-8000 only. Net effect: hospitals can never reach each other, and `central` can never reach a hospital's Postgres directly, only through that hospital's RAG service.
- **Caveat, not yet verified**: NetworkPolicy enforcement depends on the CNI actually implementing it — k3s's bundled flannel needs its network policy controller active. Once the cluster is up, test for real (`kubectl exec` into a hospital-a pod, try to curl hospital-b's service, confirm it fails) rather than trusting the YAML alone.
- Before `kubectl apply -f k8s/` will work: (1) fill in every `CHANGE_ME_*` secret value — `SERVICE_API_KEY` must be identical across `central-secrets` and all three `hospital-*-secrets`; (2) build and push the three images (`rag-service`, `agents-service`, `backend-api`) somewhere the cluster can pull them (Docker Hub is the path of least resistance for a hackathon) and replace `YOUR_DOCKERHUB_USERNAME` in every manifest; both are deployment-time steps, deferred to task #6, not done here.
- Validated: every file parses as valid YAML with `kind`/`apiVersion` present, and a cross-reference check confirms every `secretKeyRef`/`configMap` reference resolves to a key/entry that actually exists, and every Service's selector matches some Deployment's pod labels in the same namespace. Not yet validated: `kubectl apply --dry-run` or anything against a real API server — no cluster exists yet.
- No website manifest yet even though the website is now built — still needs a Deployment/Service/Ingress decision, not written. No Ingress for backend-api either; for now, port-forward or a `NodePort` Service would be the fastest way to poke at it for testing.

## Local machine notes

- Docker and k3s are not installed yet on this dev box; both need `sudo`, which requires an interactive password the Bash tool can't supply — run install commands yourself via the `!` prefix.
- Docker: `sudo apt install -y docker.io docker-compose-plugin && sudo systemctl enable --now docker && sudo usermod -aG docker $USER`
- k3s: `curl -sfL https://get.k3s.io | sudo sh -` (kubeconfig ends up at `/etc/rancher/k3s/k3s.yaml`)
- This box already has a native PostgreSQL 18 install (currently stopped, no pgvector wired in) — leave it alone, it's unrelated Kali tooling. Use the dockerized `pgvector/pgvector` image instead, don't enable the system service.

## Status

- [x] RAG service built
- [x] Agents built (signal, analysis, transaction, orchestrator)
- [x] Backend API contract built (auth, hospital routes, admin routes, manual outbreak override)
- [x] Website built (Next.js, login + hospital dashboard + admin dashboard) — type-checks, lints, builds, and boots; untested against a live backend
- [x] k8s manifests built (3x hospital RAG+pgvector, 4 agents, central Postgres, backend-api, NetworkPolicies) — website Deployment/Service/Ingress still not written (built after this task); secrets/images still need real values before `apply`
- [ ] AWS provisioning + deploy (2x EC2 joined as one k3s cluster) + rehearse pod-kill/node-kill self-healing demo
