#!/usr/bin/env bash
# Full local stack in Docker (no k8s), same shape as k8s: per hospital a hospital-db container (the
# pre-loaded pgvector image, no volume -- every `up` starts from the snapshot) + a RAG service
# (8001-8003); central Postgres (5433, persistent; `reset` reseeds it), backend-api (8000), website (3000).
# Agents run from the backend-api image: the shortage watcher (eq-watcher) starts with `up`; the
# outbreak scout (Claude + web search, ~$0.20/run) only with `$0 scout` (runs once at start, then every 6h).
# Usage: scripts/local-stack.sh up | down | build | reset | scout | status
# Needs images built first (`build`). Peak ~2.6 GB RAM running; build one image at a time.
set -euo pipefail
cd "$(dirname "$0")/.."
D() { sg docker -c "$*"; }
CFG="-e HOSPITALS_CONFIG=/cfg/hospitals.local.json -v $PWD/config/hospitals.local.json:/cfg/hospitals.local.json:ro"
NAMES="web-test backend-api-test eq-watcher eq-scout"
for h in a b c; do NAMES="$NAMES rag-hospital-$h db-hospital-$h"; done
NET=equilibrium-local

case "${1:-}" in
build)
  for s in rag-service backend-api; do D "docker build -t equilibrium/$s:latest $s"; done
  scripts/build-hospital-db.sh build
  D "docker build -t equilibrium/website:latest website"
  ;;
up)
  D "docker compose -f docker-compose.central.yml up -d central-db"
  D "docker compose -f rag-service/docker-compose.yml stop" >/dev/null 2>&1 || true  # old shared-db setup
  D "docker rm -f $NAMES rag-hospital-b-test rag-hospital-c-test" >/dev/null 2>&1 || true
  D "docker network create $NET" >/dev/null 2>&1 || true
  port=8001
  for h in a b c; do
    D "docker run -d --name db-hospital-$h --network $NET -e POSTGRES_PASSWORD=rag equilibrium/hospital-db:hospital-$h" >/dev/null
    D "docker run -d --name rag-hospital-$h --network $NET -p $port:8000 --env-file rag-service/.env -e HOSPITAL_ID=hospital-$h -e PGHOST=db-hospital-$h -e PGPORT=5432 -e PGDATABASE=rag -e PGUSER=rag -e PGPASSWORD=rag --restart on-failure equilibrium/rag-service:latest" >/dev/null
    port=$((port + 1))
  done
  D "docker run -d --name backend-api-test --network host --env-file backend-api/.env $CFG equilibrium/backend-api:latest uvicorn app.main:app --host 0.0.0.0 --port 8000" >/dev/null
  D "docker run -d --name eq-watcher --network host --env-file backend-api/.env -e WATCH_INTERVAL_SECONDS=5 equilibrium/backend-api:latest python -m app.watcher" >/dev/null
  D "docker run -d --name web-test --network host -e PORT=3000 -e BACKEND_URL=http://localhost:8000 equilibrium/website:latest" >/dev/null
  echo "Up: API http://localhost:8000, website http://localhost:3000"
  echo "Users: hospital-{a,b,c}-requester, hospital-{a,b,c}-manager, admin -- password equilibrium-demo"
  ;;
reset)
  # Fresh central seed (MVP tables only; ids match the hospital-db snapshots). Restart backend-api after.
  D "docker exec equilibrium-central-db psql -U central -c 'DROP TABLE IF EXISTS agent_events, demand_signals, suggestions, par_levels, request_targets, requests, inventory, items, users, hospitals'"
  D "docker restart backend-api-test" >/dev/null && sleep 3 && D "docker restart eq-watcher" >/dev/null && echo "central DB reseeded"
  ;;
scout)
  D "docker rm -f eq-scout" >/dev/null 2>&1 || true
  D "docker run -d --name eq-scout --network host --env-file backend-api/.env equilibrium/backend-api:latest python -m app.scout" >/dev/null
  echo "Outbreak scout started (one Claude + web search run now, then every 6h). Logs: docker logs -f eq-scout"
  ;;
down)
  D "docker rm -f $NAMES" >/dev/null 2>&1 || true
  D "docker compose -f rag-service/docker-compose.yml stop"
  D "docker compose -f docker-compose.central.yml stop"
  ;;
status)
  D "docker ps --format '{{.Names}}\t{{.Status}}'"
  ;;
*) echo "usage: $0 up|down|build|reset|scout|status"; exit 1 ;;
esac
