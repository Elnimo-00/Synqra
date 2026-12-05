# All three agents on EKS: shortage watcher, accept advisor (inside backend-api), outbreak scout.
# Prereq (Kali VM): push the backend-api image that contains them:
#   docker tag equilibrium/backend-api:latest elnimo9/backend-api:latest && docker push elnimo9/backend-api:latest
# You need an Anthropic API key from the Claude Console org that holds your credit.

# ---------- BLOCK A1 (CloudShell): Anthropic key -> secret ----------
read -s -p "Paste your Anthropic API key, then Enter: " AKEY; echo
grep -v '^ANTHROPIC_API_KEY=' ~/eq-secrets.env > ~/eq-secrets.tmp; printf 'ANTHROPIC_API_KEY=%s\n' "$AKEY" >> ~/eq-secrets.tmp; mv ~/eq-secrets.tmp ~/eq-secrets.env; chmod 600 ~/eq-secrets.env
source ~/eq-secrets.env; echo "key length: ${#ANTHROPIC_API_KEY} (must not be 0)"
kubectl -n central create secret generic agent-secrets --from-literal=ANTHROPIC_API_KEY="$ANTHROPIC_API_KEY" \
  --dry-run=client -o yaml | kubectl apply -f -

# ---------- BLOCK A2 (CloudShell): new image + advisor key + watcher + scout ----------
kubectl -n central set env deploy/backend-api --from=secret/agent-secrets
kubectl -n central set env deploy/backend-api ANTHROPIC_MODEL=claude-sonnet-5-5
kubectl -n central rollout restart deploy/backend-api
kubectl -n central rollout status deploy/backend-api --timeout=300s     # new tables: par_levels, suggestions, demand_signals
kubectl -n central apply -f - <<'YAML'
apiVersion: apps/v1
kind: Deployment
metadata: {name: shortage-watcher}
spec:
  replicas: 1
  selector: {matchLabels: {app: shortage-watcher}}
  template:
    metadata: {labels: {app: shortage-watcher}}
    spec:
      containers:
        - name: watcher
          image: elnimo9/backend-api:latest
          imagePullPolicy: Always
          command: ["python", "-m", "app.watcher"]
          env:
            - name: CENTRAL_DATABASE_URL
              valueFrom: {secretKeyRef: {name: central-secrets, key: CENTRAL_DATABASE_URL}}
            - {name: WATCH_INTERVAL_SECONDS, value: "30"}
          resources: {requests: {cpu: 20m, memory: 64Mi}, limits: {cpu: 200m, memory: 256Mi}}
---
apiVersion: apps/v1
kind: Deployment
metadata: {name: outbreak-scout}
spec:
  replicas: 1
  selector: {matchLabels: {app: outbreak-scout}}
  template:
    metadata: {labels: {app: outbreak-scout}}
    spec:
      containers:
        - name: scout
          image: elnimo9/backend-api:latest
          imagePullPolicy: Always
          command: ["python", "-m", "app.scout"]
          env:
            - name: CENTRAL_DATABASE_URL
              valueFrom: {secretKeyRef: {name: central-secrets, key: CENTRAL_DATABASE_URL}}
            - name: ANTHROPIC_API_KEY
              valueFrom: {secretKeyRef: {name: agent-secrets, key: ANTHROPIC_API_KEY}}
            - {name: ANTHROPIC_MODEL, value: claude-sonnet-5-5}
            - {name: SCOUT_INTERVAL_SECONDS, value: "43200"}   # 12h; ~$0.20 per run
          resources: {requests: {cpu: 20m, memory: 96Mi}, limits: {cpu: 300m, memory: 384Mi}}
YAML
kubectl -n central rollout status deploy/shortage-watcher --timeout=300s
kubectl -n central rollout status deploy/outbreak-scout --timeout=300s
echo "scout's first run takes ~30s:"; sleep 45; kubectl -n central logs deploy/outbreak-scout --tail=3

# ---------- BLOCK A3 (CloudShell): see all three agents through the API ----------
pkill -f "port-forward svc/backend-api" 2>/dev/null; sleep 1
kubectl -n central port-forward svc/backend-api 8080:8000 >/dev/null 2>&1 &
sleep 4
API=http://localhost:8080
tok() { curl -s -X POST $API/auth/login -H 'Content-Type: application/json' -d "{\"username\":\"$1\",\"password\":\"equilibrium-demo\"}" | python3 -c 'import json,sys;print(json.load(sys.stdin)["token"])'; }
B=$(tok hospital-b-manager); C=$(tok hospital-c-manager)
echo "== live outbreak alerts:"; curl -s $API/api/v1/signals -H "Authorization: Bearer $B" | python3 -c '
import json,sys
for s in json.load(sys.stdin): print("  x%s %s: %s" % (s["multiplier"], s["item"]["name"], s["summary"][:140]))'
echo "== hospital C suggestions:"; curl -s $API/api/v1/suggestions -H "Authorization: Bearer $C" | python3 -c '
import json,sys
for s in json.load(sys.stdin): print("  " + s["reason"][:200])'
echo "== advice for B on each incoming request:"
for id in $(curl -s $API/api/v1/incoming-requests -H "Authorization: Bearer $B" | python3 -c 'import json,sys;print(" ".join(str(r["request_id"]) for r in json.load(sys.stdin)))'); do
  curl -s $API/api/v1/incoming-requests/$id/advice -H "Authorization: Bearer $B" | python3 -c '
import json,sys
a=json.load(sys.stdin); print("  #%s %s [%s] %s" % (a["request_id"], a["recommendation"], a["source"], a["explanation"]))'
done
