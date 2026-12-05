# EKS central side (postgres:16 + backend-api), pasted into AWS CloudShell after the hospital
# blocks. No secrets inside: reuses SERVICE_API_KEY from ~/eq-secrets.env and appends JWT_SECRET +
# CENTRAL_PG_PASS there. backend-api stays ClusterIP (test via port-forward); expose later.

# ---------- BLOCK C1: deploy central ----------
source ~/eq-secrets.env
# (On the first real run CENTRAL_PG_PASS came through empty -> Postgres crash-looped with
# "superuser password is not specified". Always rewrite both values, then check lengths.)
sed -i '/^JWT_SECRET=/d;/^CENTRAL_PG_PASS=/d' ~/eq-secrets.env
printf 'JWT_SECRET=%s\nCENTRAL_PG_PASS=%s\n' "$(openssl rand -hex 32)" "$(openssl rand -hex 24)" >> ~/eq-secrets.env
source ~/eq-secrets.env
echo "lengths: pg=${#CENTRAL_PG_PASS} jwt=${#JWT_SECRET} service=${#SERVICE_API_KEY}  (none may be 0)"
kubectl -n central create secret generic central-secrets \
  --from-literal=POSTGRES_PASSWORD="$CENTRAL_PG_PASS" \
  --from-literal=CENTRAL_DATABASE_URL="postgresql://central:$CENTRAL_PG_PASS@postgres-central:5432/central" \
  --from-literal=SERVICE_API_KEY="$SERVICE_API_KEY" --from-literal=JWT_SECRET="$JWT_SECRET" \
  --dry-run=client -o yaml | kubectl apply -f -
kubectl -n central apply -f - <<'EOF'
apiVersion: v1
kind: ConfigMap
metadata: {name: hospital-registry}
data:
  hospitals.json: |
    [
      {"id": "hospital-a", "rag_url": "http://rag-hospital-a.hospital-a.svc.cluster.local:8000"},
      {"id": "hospital-b", "rag_url": "http://rag-hospital-b.hospital-b.svc.cluster.local:8000"},
      {"id": "hospital-c", "rag_url": "http://rag-hospital-c.hospital-c.svc.cluster.local:8000"}
    ]
---
apiVersion: v1
kind: PersistentVolumeClaim
metadata: {name: pg-central-data}
spec:
  accessModes: [ReadWriteOnce]
  resources: {requests: {storage: 2Gi}}
---
apiVersion: apps/v1
kind: Deployment
metadata: {name: postgres-central}
spec:
  replicas: 1
  strategy: {type: Recreate}
  selector: {matchLabels: {app: postgres-central}}
  template:
    metadata: {labels: {app: postgres-central}}
    spec:
      containers:
        - name: postgres
          image: postgres:16
          env:
            - {name: POSTGRES_USER, value: central}
            - {name: POSTGRES_DB, value: central}
            - name: POSTGRES_PASSWORD
              valueFrom: {secretKeyRef: {name: central-secrets, key: POSTGRES_PASSWORD}}
          ports: [{containerPort: 5432}]
          resources: {requests: {cpu: 100m, memory: 256Mi}, limits: {cpu: 500m, memory: 512Mi}}
          readinessProbe: {exec: {command: [pg_isready, -U, central]}, periodSeconds: 10}
          volumeMounts: [{name: data, mountPath: /var/lib/postgresql/data, subPath: pgdata}]
      volumes: [{name: data, persistentVolumeClaim: {claimName: pg-central-data}}]
---
apiVersion: v1
kind: Service
metadata: {name: postgres-central}
spec:
  selector: {app: postgres-central}
  ports: [{port: 5432, targetPort: 5432}]
---
apiVersion: apps/v1
kind: Deployment
metadata: {name: backend-api}
spec:
  replicas: 1
  selector: {matchLabels: {app: backend-api}}
  template:
    metadata: {labels: {app: backend-api}}
    spec:
      containers:
        - name: backend-api
          image: elnimo9/backend-api:latest
          env:
            - name: CENTRAL_DATABASE_URL
              valueFrom: {secretKeyRef: {name: central-secrets, key: CENTRAL_DATABASE_URL}}
            - name: SERVICE_API_KEY
              valueFrom: {secretKeyRef: {name: central-secrets, key: SERVICE_API_KEY}}
            - name: JWT_SECRET
              valueFrom: {secretKeyRef: {name: central-secrets, key: JWT_SECRET}}
          ports: [{containerPort: 8000}]
          resources: {requests: {cpu: 50m, memory: 128Mi}, limits: {cpu: 500m, memory: 384Mi}}
          livenessProbe: {httpGet: {path: /health, port: 8000}, initialDelaySeconds: 20, periodSeconds: 10}
          readinessProbe: {httpGet: {path: /health, port: 8000}, initialDelaySeconds: 5, periodSeconds: 5}
          volumeMounts: [{name: hospital-registry, mountPath: /app/config/hospitals.json, subPath: hospitals.json}]
      volumes: [{name: hospital-registry, configMap: {name: hospital-registry}}]
---
apiVersion: v1
kind: Service
metadata: {name: backend-api}
spec:
  selector: {app: backend-api}
  ports: [{port: 8000, targetPort: 8000}]
EOF
echo "Waiting for central Postgres, then backend (backend may restart once while Postgres starts)..."
kubectl -n central rollout status deploy/postgres-central --timeout=600s
kubectl -n central rollout status deploy/backend-api --timeout=600s
kubectl -n central get pods

# ---------- BLOCK C2: test the full flow through the API ----------
kubectl -n central port-forward svc/backend-api 8080:8000 >/dev/null 2>&1 &
sleep 4
API=http://localhost:8080
tok() { curl -s -X POST $API/auth/login -H 'Content-Type: application/json' -d "{\"username\":\"$1\",\"password\":\"equilibrium-demo\"}" | python3 -c 'import json,sys;print(json.load(sys.stdin)["token"])'; }
A=$(tok hospital-a-manager); B=$(tok hospital-b-manager)
echo "== health:"; curl -s $API/health; echo
echo "== B's incoming (seeded):"; curl -s $API/api/v1/incoming-requests -H "Authorization: Bearer $B" | python3 -c 'import json,sys;[print(" ",r["urgency"],r["requesting_hospital"]["name"],"->",r["quantity"],r["item"]["name"]) for r in json.load(sys.stdin)]'
echo "== A requests 10 A-positive blood (live RAG matching across hospitals):"
R=$(curl -s -X POST $API/api/v1/requests -H "Authorization: Bearer $A" -H 'Content-Type: application/json' -d '{"item_id":2,"quantity":10,"urgency":"SOS","original_request_text":"A+ blood for trauma bay"}')
echo "$R" | python3 -c 'import json,sys;d=json.load(sys.stdin);print("  request",d["id"],d["status"],"matched hospitals:",d["matched_hospitals"])'
RID=$(echo "$R" | python3 -c 'import json,sys;print(json.load(sys.stdin)["id"])')
echo "== B accepts it:"; curl -s -X POST $API/api/v1/incoming-requests/$RID/accept -H "Authorization: Bearer $B"; echo
echo "== A sees:"; curl -s $API/api/v1/requests/$RID -H "Authorization: Bearer $A" | python3 -c 'import json,sys;d=json.load(sys.stdin);print(" ",d["status"],"by",(d["accepted_by"] or {}).get("name"))'
kill %1
