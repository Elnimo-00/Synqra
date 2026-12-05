import os

import httpx

SERVICE_API_KEY = os.environ["SERVICE_API_KEY"]
TIMEOUT = httpx.Timeout(30.0)


async def ingest_file(rag_url: str, filename: str, content: bytes) -> dict:
    async with httpx.AsyncClient(timeout=TIMEOUT) as client:
        resp = await client.post(
            f"{rag_url}/ingest",
            headers={"X-API-Key": SERVICE_API_KEY},
            files={"file": (filename, content)},
        )
        resp.raise_for_status()
        return resp.json()


async def list_assets(rag_url: str) -> list[dict]:
    async with httpx.AsyncClient(timeout=TIMEOUT) as client:
        resp = await client.get(f"{rag_url}/assets", headers={"X-API-Key": SERVICE_API_KEY})
        resp.raise_for_status()
        return resp.json()
