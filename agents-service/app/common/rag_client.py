import os

import httpx

SERVICE_API_KEY = os.environ["SERVICE_API_KEY"]
TIMEOUT = httpx.Timeout(15.0)


async def list_assets(rag_url: str) -> list[dict]:
    async with httpx.AsyncClient(timeout=TIMEOUT) as client:
        resp = await client.get(f"{rag_url}/assets", headers={"X-API-Key": SERVICE_API_KEY})
        resp.raise_for_status()
        return resp.json()


async def query_assets(rag_url: str, query: str, top_k: int = 5) -> list[dict]:
    async with httpx.AsyncClient(timeout=TIMEOUT) as client:
        resp = await client.post(
            f"{rag_url}/query",
            headers={"X-API-Key": SERVICE_API_KEY},
            json={"query": query, "top_k": top_k},
        )
        resp.raise_for_status()
        return resp.json()
