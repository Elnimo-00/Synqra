# Operating Equilibrium on EKS

Day-to-day runbook for the production cluster: check it, pause it, bring it back, tear it down.
For first-time setup see the [Deployment section of the README](README.md#deployment-aws-eks).

| | |
|---|---|
| **Cluster** | `equilibrium` · EKS Auto Mode · `us-east-2` (Ohio) |
| **Where to run commands** | AWS CloudShell (bash), signed in to the account that owns the cluster |
| **Current state** | ⏸️ **Paused** since 2026-12-05. All Deployments are at 0 replicas, data kept on EBS |

---

## What runs in the cluster

| Namespace | Deployment | Replicas | Storage |
|---|---|---|---|
| `hospital-a` / `-b` / `-c` | `pg-hospital-*` (Postgres + pgvector) | 1 | 1 GiB EBS each |
| | `rag-hospital-*` (RAG service) | 1 | — |
| `central` | `postgres-central` | 1 | 2 GiB EBS |
| | `backend-api` | 1 | — |
| | `shortage-watcher` (agent) | 1 | — |
| | `outbreak-scout` (LLM agent) | **0** by choice, to save Anthropic credit | — |
| | `website` (nginx + React) | 2 | — |

Only the `website` Service is public, through a Network Load Balancer. Everything else is `ClusterIP`.
Get the public URL with `kubectl -n central get svc website` (it's kept out of this repo on purpose).

---

## ▶️ Spin up (resume from pause)

```bash
# 1. Only if kubectl can't find the cluster (fresh CloudShell environment)
aws eks update-kubeconfig --name equilibrium --region us-east-2

# 2. The replica counts saved at pause time (expect 11 lines: website 2, outbreak-scout 0, the rest 1)
cat ~/eq-replicas.txt

# 3. Restore them
while read ns d r; do kubectl -n $ns scale deploy/$d --replicas=$r; done < ~/eq-replicas.txt

# 4. Wait ~5 minutes while Auto Mode boots nodes, then check
kubectl get pods -A
kubectl -n central get svc website      # EXTERNAL-IP = the site
```

`backend-api` and `shortage-watcher` may restart once or twice while `postgres-central` starts. That's normal.
Smoke test: open the site and log in as `hospital-a-manager` / `equilibrium-demo`.

<details>
<summary><b>If <code>~/eq-replicas.txt</code> is missing</b> (CloudShell deletes home directories after 120 days of inactivity)</summary>

```bash
for ns in hospital-a hospital-b hospital-c central; do kubectl -n $ns scale deploy --all --replicas=1; done
kubectl -n central scale deploy/website --replicas=2
kubectl -n central scale deploy/outbreak-scout --replicas=0
```
</details>

<details>
<summary><b>If the <code>website</code> Service was deleted</b> (to stop the load-balancer cost)</summary>

```bash
kubectl apply -f ~/eq-website-svc.yaml   # saved at pause time; the new hostname appears in ~3 min
```
</details>

---

## ⏸️ Pause

```bash
# Save the counts. Do this only while running, never while paused, or it saves zeros
for ns in hospital-a hospital-b hospital-c central; do kubectl -n $ns get deploy -o jsonpath='{range .items[*]}{.metadata.namespace} {.metadata.name} {.spec.replicas}{"\n"}{end}'; done > ~/eq-replicas.txt
kubectl -n central get svc website -o yaml > ~/eq-website-svc.yaml

# Take the public site down first, then everything else
kubectl -n central scale deploy/website --replicas=0
for ns in hospital-a hospital-b hospital-c central; do kubectl -n $ns scale deploy --all --replicas=0; done

# Check: no pods now; nodes disappear on their own after a few minutes
kubectl get pods -A | grep -E 'hospital-|central'
kubectl get nodes
```

Nothing is deleted: the volumes, Secrets, Services and the load balancer all stay.

---

## 💰 Cost

| State | What bills | ≈ per day |
|---|---|---|
| Running | control plane + 2 nodes + NLB + EBS | ~ $7 |
| Paused | control plane ($2.40) + idle NLB ($0.60) + EBS (cents) | ~ $3 |
| Paused, NLB deleted | control plane + EBS | ~ $2.50 |
| Torn down | nothing | $0 |

Worth having: an AWS Budgets alert (Billing → Budgets → monthly cost template, email at ~$50).

---

## 🔒 Security posture while paused

Checked 2026-12-05:
- The public NLB URL times out because it has no pods behind it.
- The node security group has **no IP-range inbound rules**, only traffic from the cluster's own security group, so the nodes' public IPs can't be reached from the internet.
- No database or API pods are running.

---

## 🗑️ Full teardown (irreversible)

Order matters: deleting the cluster first leaves the NLB and EBS volumes orphaned and still billing.

```bash
kubectl -n central delete svc website                                  # 1. load balancer
kubectl delete namespace hospital-a hospital-b hospital-c central      # 2. pods, PVCs, EBS volumes
kubectl get pv                                                         #    wait until empty
aws eks delete-cluster --name equilibrium --region us-east-2           # 3. cluster (~10–15 min)
```

Then check the EC2 console in us-east-2: **Load Balancers**, **Volumes** (anything "available") and **Instances** should all be empty.
Docker Hub images, this repo and the API keys are untouched. Revoke the keys separately if you're done for good.
