# Synqra: 2-minute demo script

Two speakers: **A** drives the browser, **B** talks through the problem, the architecture and the close.
About 300 spoken words. Rehearse it twice with a timer.

## Before you start (not part of the 2 minutes)

- EKS is up and every pod is `Running` (`kubectl get pods -A`).
- Two browser tabs on the site, already logged in: tab 1 `hospital-a-manager`, tab 2 `hospital-b-manager` (password `equilibrium-demo`).
- Paranoid Pete's outbreak alert is visible on the overview. If it has expired, an admin can add one with `POST /api/v1/admin/signals`.
- Architecture diagram open in a third tab, for the closing slide.

---

## 0:00 to 0:20: The problem (B, no screen action, or on the title slide)

> "When a hospital runs out of something critical, like N95 masks during an outbreak, the hospital two miles away often has a surplus. Today nobody sees that. Staff find it through phone calls and spreadsheets, and patients wait. Synqra lets nearby hospitals find and share supplies in seconds."

## 0:20 to 1:25: Walkthrough (A drives, A speaks)

**[Tab 1, Hospital A overview]**
> "I'm the inventory manager at Hospital A. Before I do anything, our agents have already been at work. Paranoid Pete scans the news for outbreaks. He found a real measles outbreak in New York, so he raised our N95 target by 20 percent."

**[Point at the suggestions panel]**
> "Stockroom Sam watches our stock against those targets, and he flags that we're short on N95s. One click to confirm."

**[Click Confirm → the request appears, matched]**
> "That creates a request, and it's matched immediately. Each hospital's inventory sits in its own RAG service, so we search by meaning, not exact names. 'N95 respirator' finds Hospital B's stock even when they label it differently. Then central Postgres checks the real quantities."

**[Tab 2, Hospital B incoming requests and map]**
> "Now I'm Hospital B. Here's the request on the map. Analytical Amy weighs our stock, the outbreak and other open requests, and tells us it's safe to accept."

**[Click Accept]**
> "First hospital to accept wins. Stock moves in one atomic transaction, so it can never be given away twice."

**[Tab 1 → status shows ACCEPTED]**

## 1:25 to 1:50: Under the hood (B speaks, architecture slide)

> "Every piece is its own microservice on Amazon EKS: three hospital RAG services, each with its own vector database in an isolated namespace, plus the API, the website and the agents."


## 1:50 to 2:00: Tools and close (B, diagram tab)

> "We built it with the OpenAI API for the agents, LlamaIndex and pgvector for RAG, Voyage AI embeddings, and Kubernetes on AWS. Synqra: supplies go where patients need them."

---

## Backup lines if something breaks

- Matching shows 0 targets: "Postgres refused the match because nobody nearby has enough stock. RAG suggests, the database decides." Then show one of the three seeded open requests instead.
- The site won't load: switch to the architecture diagram and narrate the flow.

## Agent names

| Name | Component | What it does |
|---|---|---|
| Paranoid Pete | `outbreak-scout` (own Deployment) | Searches the web for outbreaks and raises supply targets |
| Stockroom Sam | `shortage-watcher` (own Deployment) | Compares stock with targets and suggests requests |
| Analytical Amy | accept advisor (inside `backend-api`) | Advises a hospital whether to accept or decline a request |
