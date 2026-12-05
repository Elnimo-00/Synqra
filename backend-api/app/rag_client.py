import os

import httpx

SERVICE_API_KEY = os.environ["SERVICE_API_KEY"]
TIMEOUT = httpx.Timeout(30.0)

# All central-inventory documents in a hospital's RAG store share this source, so a re-sync
# replaces them and queries can filter out anything else (e.g. old CSV uploads).
INVENTORY_SOURCE = "central-inventory"


async def query(rag_url: str, text: str, top_k: int = 5) -> list[dict]:
    async with httpx.AsyncClient(timeout=TIMEOUT) as client:
        resp = await client.post(
            f"{rag_url}/query",
            headers={"X-API-Key": SERVICE_API_KEY},
            json={"query": text, "top_k": top_k, "filters": {"source_filename": INVENTORY_SOURCE}},
        )
        resp.raise_for_status()
        return resp.json()


async def ingest_records(rag_url: str, records: list[dict]) -> dict:
    async with httpx.AsyncClient(timeout=TIMEOUT) as client:
        resp = await client.post(
            f"{rag_url}/ingest-records",
            headers={"X-API-Key": SERVICE_API_KEY},
            json={"source": INVENTORY_SOURCE, "records": records},
        )
        resp.raise_for_status()
        return resp.json()
