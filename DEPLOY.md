# Deploying Equilibrium to AWS (2× EC2, one k3s cluster)

Docker Hub account: **`elnimo9`** (lowercase; Docker Hub names are always lowercase).
Placeholders: `SERVER_IP` / `SERVER_PRIVATE_IP` = `eq-server`'s public / private IPv4, `AGENT_IP` = `eq-agent`'s public IPv4.

## 0. Push images (Kali VM) — done 2026-12-05

```bash
cd ~/hackathon
DH=elnimo9
docker login -u $DH
for h in a b c; do
  docker tag equilibrium/hospital-db:hospital-${h} ${DH}/hospital-db:hospital-${h}
  docker push ${DH}/hospital-db:hospital-${h}
done
for s in rag-service backend-api website; do
  docker tag equilibrium/${s}:latest ${DH}/${s}:latest
  docker push ${DH}/${s}:latest
done
```

The local shell is **zsh**: always write `${s}:latest`, never `$s:latest`. zsh reads `:l` as a
modifier and produces `rag-serviceatest`. Images are amd64, so the instances must be x86, not Arm.

## 1. Region
Use **us-east-1 (N. Virginia)** for everything.

## 2. Key pair
EC2 → Network & Security → Key Pairs → Create: name `equilibrium`, RSA, `.pem`. Then on the VM:
`mv ~/Downloads/equilibrium.pem ~/.ssh/ && chmod 400 ~/.ssh/equilibrium.pem`

## 3. Security group `equilibrium-sg` (default VPC)
Inbound rules:

| Type | Port | Source | Why |
|---|---|---|---|
| SSH | 22 | My IP | SSH |
| HTTP | 80 | Anywhere-IPv4 | website (Traefik ingress) |
| Custom TCP | 30080 | Anywhere-IPv4 | API NodePort (optional; for a local frontend) |
| All traffic | all | `equilibrium-sg` itself | node↔node: k3s 6443, flannel 8472/udp, kubelet 10250 |

Add the self-reference rule after creating the group (Edit inbound rules → source = the group's `sg-…` id).

## 4. Two instances
Launch instances:
- Name `equilibrium`, **Ubuntu Server 24.04 LTS 64-bit (x86)**, **t3.large**
- Key pair `equilibrium`, existing security group `equilibrium-sg`, auto-assign public IP on
- **20 GiB gp3**, **Number of instances: 2**

Rename them `eq-server` / `eq-agent` and note their IPs.
Recommended: allocate an Elastic IP and associate it with `eq-server`. It then becomes `SERVER_IP` and survives a stop/start.

## 5. k3s server
```bash
ssh -i ~/.ssh/equilibrium.pem ubuntu@SERVER_IP
curl -sfL https://get.k3s.io | sh -s - --write-kubeconfig-mode 644
sudo cat /var/lib/rancher/k3s/server/node-token      # = TOKEN
kubectl get nodes
```

## 6. k3s agent
```bash
ssh -i ~/.ssh/equilibrium.pem ubuntu@AGENT_IP
curl -sfL https://get.k3s.io | K3S_URL=https://SERVER_PRIVATE_IP:6443 K3S_TOKEN=TOKEN sh -
```
On the server, `kubectl get nodes` should show 2 Ready nodes. If the agent never joins, the self-reference SG rule is missing.

## 7. Render manifests (Kali VM) — once per cluster
```bash
cd ~/hackathon
scripts/render-k8s.sh elnimo9
scp -i ~/.ssh/equilibrium.pem -r k8s/rendered ubuntu@SERVER_IP:~/k8s
```
`k8s/rendered/` is gitignored and holds the real secrets: the Voyage key from `rag-service/.env`, plus freshly generated DB passwords, `SERVICE_API_KEY` and `JWT_SECRET`. It skips `04-agents.yaml`.
**Don't re-render against a running cluster.** The new passwords won't match the databases that already exist. To change one manifest later, copy the template and replace `YOUR_DOCKERHUB_USERNAME` by hand.

## 8. Deploy (server)
```bash
kubectl apply -f ~/k8s/
kubectl get pods -A -w
```
Expected: `pg-hospital-x` and `rag-hospital-x` in each `hospital-x` namespace, plus `postgres-central`, `backend-api` and 2× `website` in `central`. A few RAG restarts at first are normal while the databases load their snapshots.

## 9. Use it
Open `http://SERVER_IP/` (any node's IP works). Log in as `hospital-b-manager` / `equilibrium-demo`: 3 incoming requests, 2 of them SOS.
The API is also directly reachable at `http://SERVER_IP:30080`.

## Troubleshooting (server)
```bash
kubectl get pods -A
kubectl -n <ns> describe pod <pod>      # Events at the bottom
kubectl -n central logs deploy/backend-api
kubectl -n hospital-a logs deploy/rag-hospital-a
```
- `ImagePullBackOff`: wrong name or image not pushed.
- Browser times out: port 80 is missing from the security group.
- Requests match 0 hospitals: check the RAG logs (usually the Voyage key).

## Verify hospital isolation (NetworkPolicies)
```bash
kubectl -n hospital-a run t --rm -it --image=busybox --restart=Never -- wget -qO- -T 3 http://rag-hospital-b.hospital-b.svc.cluster.local:8000/health   # must time out
kubectl -n central    run t --rm -it --image=busybox --restart=Never -- wget -qO- -T 3 http://rag-hospital-b.hospital-b.svc.cluster.local:8000/health   # must print ok
```

## Self-healing demo
- **Pod kill:** `kubectl -n central delete pod -l app=backend-api`. A replacement is running in seconds.
- **Node kill:** check `kubectl get pods -A -o wide`, then stop `eq-agent` in the console. Its pods move to the server after about 5 minutes.
  Database pods use local-path volumes, so they **can't** move. Kill the node that isn't holding the databases you need.

## Updating after a code change
Rebuild locally, then `docker tag … elnimo9/<image>:latest && docker push elnimo9/<image>:latest`. Then on the server:
`kubectl -n central rollout restart deploy/backend-api` (or `deploy/website`, or `-n hospital-x deploy/rag-hospital-x`).
If you change `backend-api/app/seed.py`, rebuild the hospital-db images first: `scripts/build-hospital-db.sh snapshot && scripts/build-hospital-db.sh build`.

## Reset / cost / teardown (k3s)
> Running on **EKS** instead? Use [`OPERATIONS.md`](OPERATIONS.md) for pause, resume, cost and teardown.
- **Reset all data:** `kubectl delete -f ~/k8s/ && kubectl apply -f ~/k8s/`. This drops the volumes; central reseeds and the hospital DBs reload their snapshots.
- **Cost:** about $4/day for 2× t3.large. Pause by stopping both instances; k3s comes back on start.
- **Teardown:** terminate both instances **and release the Elastic IP**, which bills while unattached.
