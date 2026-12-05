#!/usr/bin/env bash
# Full local stack in Docker (no k8s): 1 pgvector DB holding all 3 hospitals' tables, 3 RAG services
# (8001-8003), central Postgres (5433), backend-api (8000), analysis/transaction/orchestrator agents,
# website (3000). Signal agent is left out on purpose (costs Claude+Tavily calls) -- use the admin
# page's outbreak toggle, or `$0 signal` to run it.
# Usage: scripts/local-stack.sh up | down | build | signal | status
# Needs images built first (`build`). Peak ~2.6 GB RAM running; build one image at a time.
set -euo pipefail
cd "$(dirname "$0")/.."
D() { sg docker -c "$*"; }
U=postgresql://central:central@localhost:5433/central
CFG="-e HOSPITALS_CONFIG=/cfg/hospitals.local.json -v $PWD/config/hospitals.local.json:/cfg/hospitals.local.json:ro"
NAMES="web-test backend-api-test eq-analysis eq-transaction eq-orchestrator eq-signal rag-hospital-b-test rag-hospital-c-test"

case "${1:-}" in
build)
  for s in rag-service backend-api agents-service; do D "docker build -t equilibrium/$s:latest $s"; done
  D "docker build --build-arg NEXT_PUBLIC_API_BASE_URL=http://localhost:8000 -t equilibrium/website:latest website"
  ;;
up)
  D "docker compose -f agents-service/docker-compose.yml up -d central-db"
  D "docker compose -f rag-service/docker-compose.yml up -d db rag-hospital-a"
  D "docker rm -f $NAMES" >/dev/null 2>&1 || true
  D "docker run -d --name rag-hospital-b-test --network rag-service_default --env-file rag-service/.env -e HOSPITAL_ID=hospital-b -e PGHOST=db -p 8002:8000 equilibrium/rag-service:latest" >/dev/null
  D "docker run -d --name rag-hospital-c-test --network rag-service_default --env-file rag-service/.env -e HOSPITAL_ID=hospital-c -e PGHOST=db -p 8003:8000 equilibrium/rag-service:latest" >/dev/null
  D "docker run -d --name backend-api-test --network host --env-file backend-api/.env $CFG equilibrium/backend-api:latest uvicorn app.main:app --host 0.0.0.0 --port 8000" >/dev/null
  for r in analysis transaction orchestrator; do
    D "docker run -d --name eq-$r --network host --env-file agents-service/.env -e AGENT_ROLE=$r -e CENTRAL_DATABASE_URL=$U $CFG equilibrium/agents-service:latest" >/dev/null
  done
  D "docker run -d --name web-test -p 3000:3000 equilibrium/website:latest" >/dev/null
  echo "Up: website http://localhost:3000 (users admin / hospital-a|b|c, password equilibrium-demo)"
  ;;
signal)
  D "docker rm -f eq-signal" >/dev/null 2>&1 || true
  D "docker run -d --name eq-signal --network host --env-file agents-service/.env -e AGENT_ROLE=signal -e CENTRAL_DATABASE_URL=$U equilibrium/agents-service:latest" >/dev/null
  echo "Signal agent started (one cycle per SIGNAL_POLL_INTERVAL_SECONDS, default 30 min)"
  ;;
down)
  D "docker rm -f $NAMES" >/dev/null 2>&1 || true
  D "docker compose -f rag-service/docker-compose.yml stop"
  D "docker compose -f agents-service/docker-compose.yml stop"
  ;;
status)
  D "docker ps --format '{{.Names}}\t{{.Status}}'"
  ;;
*) echo "usage: $0 up|down|build|signal|status"; exit 1 ;;
esac
