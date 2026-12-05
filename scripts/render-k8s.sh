#!/usr/bin/env bash
# Writes deployable manifests to k8s/rendered/ (gitignored -- contains real secrets):
# Docker Hub username filled in, CHANGE_ME_* replaced. Keys come from the local .env files
# (VOYAGE from rag-service/.env; ANTHROPIC/TAVILY from backend-api/.env if present);
# DB passwords, SERVICE_API_KEY and JWT_SECRET are generated fresh.
# --eks: also skip the website (07), add the EKS Auto Mode StorageClass, and pack everything into
#        k8s/rendered.tar.gz (one file to upload to AWS CloudShell).
# Run ONCE per cluster: re-running generates new passwords that won't match existing databases.
# Usage: scripts/render-k8s.sh <dockerhub-username> [--eks]
set -euo pipefail
cd "$(dirname "$0")/.."
USER_NAME=${1:?usage: $0 <dockerhub-username> [--eks]}
EKS=${2:-}
# Docker Hub names are lowercase; an uppercase first component makes Docker treat it as a registry hostname.
if [ "$USER_NAME" != "$(printf '%s' "$USER_NAME" | tr '[:upper:]' '[:lower:]')" ]; then
  echo "Docker Hub username must be lowercase (got '$USER_NAME')"; exit 1
fi
envval() { grep -s "^$2=" "$1" | head -1 | cut -d= -f2-; }
rand() { python3 -c 'import secrets; print(secrets.token_hex(24))'; }
export DH="$USER_NAME"
export VOYAGE=$(envval rag-service/.env VOYAGE_API_KEY)
export ANTHROPIC=$(envval backend-api/.env ANTHROPIC_API_KEY)
export TAVILY=$(envval backend-api/.env TAVILY_API_KEY)
export PG_CENTRAL=$(rand) PG_A=$(rand) PG_B=$(rand) PG_C=$(rand) SHARED=$(rand) JWT=$(rand)
[ -n "$VOYAGE" ] || { echo "VOYAGE_API_KEY missing in rag-service/.env"; exit 1; }
rm -rf k8s/rendered && mkdir -p k8s/rendered
for f in k8s/0*.yaml; do
  if [ "$EKS" = "--eks" ]; then case "$f" in *07-website*) continue ;; esac; fi
  python3 -I - "$f" "k8s/rendered/$(basename "$f")" <<'PY'
import os, sys
s = open(sys.argv[1]).read()
e = os.environ
for old, new in [
    ("YOUR_DOCKERHUB_USERNAME", e["DH"]),
    ("CHANGE_ME_PG_PASSWORD_A", e["PG_A"]), ("CHANGE_ME_PG_PASSWORD_B", e["PG_B"]),
    ("CHANGE_ME_PG_PASSWORD_C", e["PG_C"]), ("CHANGE_ME_PG_PASSWORD", e["PG_CENTRAL"]),
    ("CHANGE_ME_SHARED_SECRET", e["SHARED"]), ("CHANGE_ME_LONG_RANDOM_STRING", e["JWT"]),
    ("CHANGE_ME_VOYAGE_KEY", e["VOYAGE"]),
    ("CHANGE_ME_ANTHROPIC_KEY", e["ANTHROPIC"] or "unused"), ("CHANGE_ME_TAVILY_KEY", e["TAVILY"] or "unused"),
]:
    s = s.replace(old, new)
assert "CHANGE_ME" not in s and "YOUR_DOCKERHUB" not in s, sys.argv[1]
open(sys.argv[2], "w").write(s)
PY
done
if [ "$EKS" = "--eks" ]; then
  cp k8s/eks/storageclass.yaml k8s/rendered/00-eks-storageclass.yaml
  tar -czf k8s/rendered.tar.gz -C k8s rendered
  chmod 600 k8s/rendered.tar.gz
  echo "Bundle for CloudShell: $PWD/k8s/rendered.tar.gz"
fi
chmod 600 k8s/rendered/*
echo "Rendered $(ls k8s/rendered | wc -l) files into k8s/rendered/ (do not commit)"; ls k8s/rendered
