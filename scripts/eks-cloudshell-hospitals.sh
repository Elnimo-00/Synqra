# EKS hospital side, pasted into AWS CloudShell block by block. Contains no secrets:
# CloudShell generates passwords and prompts for the Voyage key, saving them to ~/eq-secrets.env
# (reuse it later for central -- SERVICE_API_KEY must match). Cluster: equilibrium, us-east-2.

# ---------- BLOCK 1: connect + secrets ----------
aws eks wait cluster-active --name equilibrium --region us-east-2 && aws eks update-kubeconfig --name equilibrium --region us-east-2
read -s -p "Paste your Voyage API key, then Enter: " VOYAGE; echo
printf 'VOYAGE=%s\nSERVICE_API_KEY=%s\nPG_PASS=%s\n' "$VOYAGE" "$(openssl rand -hex 24)" "$(openssl rand -hex 24)" > ~/eq-secrets.env
chmod 600 ~/eq-secrets.env && echo "saved ~/eq-secrets.env"

# ---------- BLOCK 2: storage + 3 hospitals + isolation ----------
source ~/eq-secrets.env
kubectl apply -f - <<'EOF'
apiVersion: storage.k8s.io/v1
kind: StorageClass
metadata:
  name: auto-ebs-sc
  annotations: {storageclass.kubernetes.io/is-default-class: "true"}
provisioner: ebs.csi.eks.amazonaws.com
volumeBindingMode: WaitForFirstConsumer
parameters: {type: gp3, encrypted: "true"}
EOF
kubectl create namespace central --dry-run=client -o yaml | kubectl apply -f -
for h in a b c; do
kubectl create namespace hospital-$h --dry-run=client -o yaml | kubectl apply -f -
kubectl -n hospital-$h create secret generic hospital-$h-secrets \
  --from-literal=PGPASSWORD="$PG_PASS" --from-literal=VOYAGE_API_KEY="$VOYAGE" \
  --from-literal=SERVICE_API_KEY="$SERVICE_API_KEY" --dry-run=client -o yaml | kubectl apply -f -
kubectl -n hospital-$h apply -f - <<EOF
apiVersion: v1
kind: PersistentVolumeClaim
metadata: {name: pg-hospital-$h-data}
spec:
  accessModes: [ReadWriteOnce]
  resources: {requests: {storage: 1Gi}}
---
apiVersion: apps/v1
kind: Deployment
metadata: {name: pg-hospital-$h}
spec:
  replicas: 1
  strategy: {type: Recreate}
  selector: {matchLabels: {app: pg-hospital-$h}}
  template:
    metadata: {labels: {app: pg-hospital-$h}}
    spec:
      containers:
        - name: postgres
          image: elnimo9/hospital-db:hospital-$h
          env:
            - {name: POSTGRES_USER, value: rag}
            - {name: POSTGRES_DB, value: rag}
            - name: POSTGRES_PASSWORD
              valueFrom: {secretKeyRef: {name: hospital-$h-secrets, key: PGPASSWORD}}
          ports: [{containerPort: 5432}]
          resources: {requests: {cpu: 100m, memory: 256Mi}, limits: {cpu: 500m, memory: 512Mi}}
          readinessProbe: {exec: {command: [pg_isready, -U, rag]}, periodSeconds: 10}
          volumeMounts: [{name: data, mountPath: /var/lib/postgresql/data, subPath: pgdata}]
      volumes: [{name: data, persistentVolumeClaim: {claimName: pg-hospital-$h-data}}]
---
apiVersion: v1
kind: Service
metadata: {name: pg-hospital-$h}
spec:
  selector: {app: pg-hospital-$h}
  ports: [{port: 5432, targetPort: 5432}]
---
apiVersion: apps/v1
kind: Deployment
metadata: {name: rag-hospital-$h}
spec:
  replicas: 1
  selector: {matchLabels: {app: rag-hospital-$h}}
  template:
    metadata: {labels: {app: rag-hospital-$h}}
    spec:
      containers:
        - name: rag-service
          image: elnimo9/rag-service:latest
          env:
            - {name: HOSPITAL_ID, value: hospital-$h}
            - {name: PGHOST, value: pg-hospital-$h}
            - {name: PGPORT, value: "5432"}
            - {name: PGDATABASE, value: rag}
            - {name: PGUSER, value: rag}
            - {name: EMBED_MODEL, value: voyage-3}
            - {name: EMBED_DIM, value: "1024"}
            - name: PGPASSWORD
              valueFrom: {secretKeyRef: {name: hospital-$h-secrets, key: PGPASSWORD}}
            - name: VOYAGE_API_KEY
              valueFrom: {secretKeyRef: {name: hospital-$h-secrets, key: VOYAGE_API_KEY}}
            - name: SERVICE_API_KEY
              valueFrom: {secretKeyRef: {name: hospital-$h-secrets, key: SERVICE_API_KEY}}
          ports: [{containerPort: 8000}]
          resources: {requests: {cpu: 50m, memory: 320Mi}, limits: {cpu: 500m, memory: 640Mi}}
          livenessProbe: {httpGet: {path: /health, port: 8000}, initialDelaySeconds: 30, periodSeconds: 10}
          readinessProbe: {httpGet: {path: /health, port: 8000}, initialDelaySeconds: 5, periodSeconds: 5}
---
apiVersion: v1
kind: Service
metadata: {name: rag-hospital-$h}
spec:
  selector: {app: rag-hospital-$h}
  ports: [{port: 8000, targetPort: 8000}]
---
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata: {name: default-deny-ingress}
spec: {podSelector: {}, policyTypes: [Ingress]}
---
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata: {name: allow-rag-to-own-db}
spec:
  podSelector: {matchLabels: {app: pg-hospital-$h}}
  policyTypes: [Ingress]
  ingress: [{from: [{podSelector: {matchLabels: {app: rag-hospital-$h}}}], ports: [{protocol: TCP, port: 5432}]}]
---
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata: {name: allow-central-to-rag}
spec:
  podSelector: {matchLabels: {app: rag-hospital-$h}}
  policyTypes: [Ingress]
  ingress: [{from: [{namespaceSelector: {matchLabels: {kubernetes.io/metadata.name: central}}}], ports: [{protocol: TCP, port: 8000}]}]
EOF
done
echo "Waiting for pods (first time: node boot + image pulls, ~3-6 min)..."
for h in a b c; do kubectl -n hospital-$h wait --for=condition=Ready pod --all --timeout=600s; done
kubectl get pods -A | grep hospital

# ---------- BLOCK 3: test hospital B's search ----------
source ~/eq-secrets.env
kubectl -n hospital-b port-forward svc/rag-hospital-b 8000:8000 >/dev/null 2>&1 &
sleep 4
curl -s localhost:8000/health; echo
curl -s localhost:8000/query -H "X-API-Key: $SERVICE_API_KEY" -H 'Content-Type: application/json' \
  -d '{"query":"universal donor blood for surgery","top_k":2}' | python3 -m json.tool | grep -E '"(item_name|inventory_id|score)"'
kill %1
