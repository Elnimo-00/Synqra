# Production rollout on EKS (cluster "equilibrium", us-east-2, Auto Mode): wake the cluster back up,
# roll the new backend-api, and put the website on the internet behind an AWS NLB.
# Paste each block into AWS CloudShell separately and read its output before the next one.
# Images were pushed from the Kali VM; they're pinned by digest so every pod runs exactly the
# tested build (re-pushing :latest later won't change a running pod by surprise):
BACKEND_IMG=elnimo9/backend-api@sha256:d42ebc0c6dc67ab40614238c5f2bca3167be0caa3f5af6931269ddf4fed3de3b
WEBSITE_IMG=elnimo9/website@sha256:42231cf8564376b002ed8e9d20e5e362a1041638440e8aa14af2ea6281113cda

# ---------- BLOCK P0: where things stand (changes nothing) ----------
aws eks update-kubeconfig --region us-east-2 --name equilibrium >/dev/null
kubectl get nodes
kubectl get deploy -A | grep -E 'NAMESPACE|hospital-|central'
kubectl get pvc -A | grep -E 'NAMESPACE|hospital-|central'

# ---------- BLOCK P1: wake everything up (each Deployment to 1 replica) ----------
# Auto Mode adds nodes on its own once pods are pending (~1-2 min). PVC data (EBS) is kept.
for ns in hospital-a hospital-b hospital-c central; do kubectl -n $ns scale deploy --all --replicas=1; done
for ns in hospital-a hospital-b hospital-c central; do
  for d in $(kubectl -n $ns get deploy -o name); do kubectl -n $ns rollout status $d --timeout=600s; done
done
kubectl get pods -A | grep -E 'hospital-|central'

# ---------- BLOCK P2: new backend-api (?status=ALL history, PDF inventory upload) ----------
BACKEND_IMG=elnimo9/backend-api@sha256:d42ebc0c6dc67ab40614238c5f2bca3167be0caa3f5af6931269ddf4fed3de3b
kubectl -n central set image deploy/backend-api backend-api=$BACKEND_IMG
kubectl -n central set image deploy/shortage-watcher watcher=$BACKEND_IMG
kubectl -n central rollout status deploy/backend-api --timeout=300s
kubectl -n central rollout status deploy/shortage-watcher --timeout=300s
kubectl -n central get deploy backend-api -o jsonpath='{.spec.template.spec.containers[0].image}{"\n"}'

# ---------- BLOCK P3: website + public load balancer ----------
# Auto Mode only puts an internet-facing NLB in subnets tagged kubernetes.io/role/elb=1:
# tag the cluster's public subnets (harmless if already tagged).
VPC=$(aws eks describe-cluster --region us-east-2 --name equilibrium --query cluster.resourcesVpcConfig.vpcId --output text)
PUB=$(aws ec2 describe-subnets --region us-east-2 --filters Name=vpc-id,Values=$VPC Name=map-public-ip-on-launch,Values=true --query 'Subnets[].SubnetId' --output text)
echo "public subnets: $PUB"; aws ec2 create-tags --region us-east-2 --resources $PUB --tags Key=kubernetes.io/role/elb,Value=1
WEBSITE_IMG=elnimo9/website@sha256:42231cf8564376b002ed8e9d20e5e362a1041638440e8aa14af2ea6281113cda
# Who may open the site. 0.0.0.0/0 = anyone (demo logins are public knowledge, data is fake).
# To lock it to one network instead, put that network's public IP here as x.x.x.x/32.
ALLOW_CIDR=0.0.0.0/0
kubectl -n central apply -f - <<YAML
apiVersion: apps/v1
kind: Deployment
metadata: {name: website}
spec:
  replicas: 2
  selector: {matchLabels: {app: website}}
  template:
    metadata: {labels: {app: website}}
    spec:
      containers:
        - name: website
          image: $WEBSITE_IMG
          env:
            - {name: PORT, value: "8080"}
            - {name: BACKEND_URL, value: "http://backend-api.central.svc.cluster.local:8000"}
          ports: [{containerPort: 8080}]
          resources: {requests: {cpu: 20m, memory: 32Mi}, limits: {cpu: 200m, memory: 128Mi}}
          livenessProbe: {httpGet: {path: /healthz, port: 8080}, periodSeconds: 10}
          readinessProbe: {httpGet: {path: /healthz, port: 8080}, periodSeconds: 5}
---
apiVersion: v1
kind: Service
metadata:
  name: website
  annotations:
    service.beta.kubernetes.io/aws-load-balancer-scheme: internet-facing
spec:
  type: LoadBalancer
  loadBalancerClass: eks.amazonaws.com/nlb
  loadBalancerSourceRanges: ["$ALLOW_CIDR"]
  selector: {app: website}
  ports: [{port: 80, targetPort: 8080}]
YAML
kubectl -n central rollout status deploy/website --timeout=300s
echo "waiting for the load balancer hostname..."
for i in $(seq 1 40); do H=$(kubectl -n central get svc website -o jsonpath='{.status.loadBalancer.ingress[0].hostname}'); [ -n "$H" ] && break; sleep 10; done
echo "SITE: http://$H   (DNS + target health take another 2-4 min before it answers)"

# ---------- BLOCK P4: smoke test through the load balancer ----------
H=$(kubectl -n central get svc website -o jsonpath='{.status.loadBalancer.ingress[0].hostname}'); S=http://$H
until curl -sf -m 5 $S/healthz >/dev/null; do echo "not up yet..."; sleep 15; done; echo "site is up: $S"
tok() { curl -s -X POST $S/auth/login -H 'Content-Type: application/json' -d "{\"username\":\"$1\",\"password\":\"equilibrium-demo\"}" | python3 -c 'import json,sys;print(json.load(sys.stdin)["token"])'; }
A=$(tok hospital-a-requester); B=$(tok hospital-b-manager); echo "logins: ${#A} ${#B} chars (0 = failed)"
for p in / /login /manage/overview /request/new; do printf "%-18s %s\n" $p $(curl -s -o /dev/null -w '%{http_code}' $S$p); done
echo "== new request from A (matching runs RAG + Voyage in the cluster):"
curl -s -X POST $S/api/v1/requests -H "Authorization: Bearer $A" -H 'Content-Type: application/json' \
  -d '{"item_id":2,"quantity":2,"original_request_text":"prod smoke test","urgency":"NORMAL"}' | python3 -c 'import json,sys;d=json.load(sys.stdin);print("  request",d.get("id"),"matched",d.get("matched_hospitals"),d.get("detail",""))'
echo "== B history (?status=ALL, new endpoint):"
curl -s "$S/api/v1/incoming-requests?status=ALL" -H "Authorization: Bearer $B" | python3 -c 'import json,sys;[print("  #%s %s %s" % (r["request_id"],r["item"]["name"],r["target_status"])) for r in json.load(sys.stdin)]'
echo "== agents: suggestions for A, latest feed events:"
curl -s $S/api/v1/suggestions -H "Authorization: Bearer $A" | python3 -c 'import json,sys;[print("  "+s["reason"][:110]) for s in json.load(sys.stdin)]'
curl -s "$S/api/v1/agent-events?limit=3" -H "Authorization: Bearer $B" | python3 -c 'import json,sys;[print("  [%s] %s" % (e["agent"],e["message"][:110])) for e in json.load(sys.stdin)["events"]]'
echo "Open in a browser: $S"

# ---------- Afterwards: back to zero (stops compute cost; keeps data; the NLB itself costs ~\$0.6/day) ----------
# for ns in hospital-a hospital-b hospital-c central; do kubectl -n $ns scale deploy --all --replicas=0; done
# Remove the public site entirely:  kubectl -n central delete svc website
