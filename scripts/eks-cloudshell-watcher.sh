# Shortage watcher on EKS. Prereq (Kali VM): rebuild + push the backend-api image, which now
# contains the watcher, the par_levels/suggestions tables and the /suggestions + /par-levels routes:
#   docker build -t equilibrium/backend-api:latest backend-api
#   docker tag equilibrium/backend-api:latest elnimo9/backend-api:latest && docker push elnimo9/backend-api:latest

# ---------- BLOCK W1 (CloudShell): new backend image + watcher Deployment ----------
kubectl -n central rollout restart deploy/backend-api
kubectl -n central rollout status deploy/backend-api --timeout=300s   # creates the new tables + default par levels
kubectl -n central apply -f - <<'EOF'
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
EOF
kubectl -n central rollout status deploy/shortage-watcher --timeout=300s
sleep 35; kubectl -n central logs deploy/shortage-watcher --tail=5

# ---------- BLOCK W2 (CloudShell): see the suggestions through the API ----------
pkill -f "port-forward svc/backend-api" 2>/dev/null; sleep 1
kubectl -n central port-forward svc/backend-api 8080:8000 >/dev/null 2>&1 &
sleep 4
API=http://localhost:8080
for h in a b c; do
  T=$(curl -s -X POST $API/auth/login -H 'Content-Type: application/json' -d "{\"username\":\"hospital-$h-manager\",\"password\":\"equilibrium-demo\"}" | python3 -c 'import json,sys;print(json.load(sys.stdin)["token"])')
  echo "== hospital-$h suggestions:"
  curl -s $API/api/v1/suggestions -H "Authorization: Bearer $T" | python3 -c '
import json,sys
for s in json.load(sys.stdin): print("  #%s %s" % (s["id"], s["reason"]))'
done
