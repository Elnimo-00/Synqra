# hospital-db

One pgvector image per hospital (`equilibrium/hospital-db:hospital-{a,b,c}`), each pre-loaded with
`<hospital>.sql`: that hospital's RAG table (`data_asset_chunks_<hospital>`) holding one embedded
document per **seed** inventory row. Every document's metadata carries the `inventory_id` that
backend-api's seed (`backend-api/app/seed.py`, explicit ids) gives the same row in central
Postgres, which is how a RAG hit is validated against the authoritative quantity.

- `scripts/build-hospital-db.sh build` builds the 3 images from the committed dumps. Needs no Voyage key.
- `scripts/build-hospital-db.sh snapshot` regenerates the dumps (real Voyage calls, ~24 embeddings):
  throwaway pgvector + rag-service per hospital, `POST /ingest-records` with
  `python -m app.rag_docs <hospital>`, then `pg_dump`. Re-run after changing items, inventory or
  aliases in `seed.py`; otherwise the images and central DB disagree on what exists.

The RAG service still needs `VOYAGE_API_KEY` at runtime: every `/query` embeds the query text.
