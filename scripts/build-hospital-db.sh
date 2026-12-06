#!/usr/bin/env bash
# Reproducible per-hospital RAG databases (pgvector image + committed SQL snapshot per hospital).
# Usage: scripts/build-hospital-db.sh snapshot | build
#   snapshot: regenerate hospital-db/<hospital>.sql from backend-api's seed (needs the rag-service and
#             backend-api images built, and rag-service/.env with real VOYAGE_API_KEY + SERVICE_API_KEY)
#   build:    docker build equilibrium/hospital-db:<hospital> for all three from the committed dumps
set -euo pipefail
cd "$(dirname "$0")/.."
D() { sg docker -c "$*"; }
HOSPITALS="hospital-a hospital-b hospital-c"
NET=eq-snapshot

snapshot() {
  local key; key=$(grep '^SERVICE_API_KEY=' rag-service/.env | cut -d= -f2-)
  D "docker network create $NET" >/dev/null 2>&1 || true
  trap 'D "docker rm -f snap-db snap-rag" >/dev/null 2>&1; D "docker network rm $NET" >/dev/null 2>&1 || true' EXIT
  for h in $HOSPITALS; do
    echo "== $h"
    D "docker rm -f snap-db snap-rag" >/dev/null 2>&1 || true
    D "docker run -d --name snap-db --network $NET -e POSTGRES_USER=rag -e POSTGRES_PASSWORD=rag -e POSTGRES_DB=rag pgvector/pgvector:pg16" >/dev/null
    until D "docker exec snap-db pg_isready -U rag -d rag -h 127.0.0.1" >/dev/null 2>&1; do sleep 1; done
    sleep 2  # initdb restarts the server once after pg_isready first succeeds
    until D "docker exec snap-db pg_isready -U rag -d rag -h 127.0.0.1" >/dev/null 2>&1; do sleep 1; done
    D "docker run -d --name snap-rag --network $NET -p 127.0.0.1:18000:8000 --env-file rag-service/.env -e HOSPITAL_ID=$h -e PGHOST=snap-db -e PGPORT=5432 -e PGDATABASE=rag -e PGUSER=rag -e PGPASSWORD=rag equilibrium/rag-service:latest" >/dev/null
    until curl -sf http://127.0.0.1:18000/health >/dev/null; do sleep 1; done
    D "docker run --rm --entrypoint python equilibrium/backend-api:latest -m app.rag_docs $h" \
      | python3 -I -c 'import json,sys; print(json.dumps({"source":"central-inventory","records":json.load(sys.stdin)}))' \
      | curl -sf -X POST http://127.0.0.1:18000/ingest-records -H "X-API-Key: $key" -H 'Content-Type: application/json' --data-binary @-
    echo
    D "docker exec snap-db pg_dump -U rag -d rag --no-owner --no-privileges" > "hospital-db/$h.sql"
    echo "wrote hospital-db/$h.sql ($(grep -c '^' "hospital-db/$h.sql") lines)"
  done
}

build() {
  for h in $HOSPITALS; do
    D "docker build -q --build-arg HOSPITAL=$h -t equilibrium/hospital-db:$h hospital-db"
  done
}

case "${1:-}" in
snapshot) snapshot ;;
build) build ;;
*) echo "usage: $0 snapshot|build"; exit 1 ;;
esac
