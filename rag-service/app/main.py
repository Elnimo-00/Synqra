import os

from fastapi import Depends, FastAPI, File, Header, HTTPException, UploadFile
from pydantic import BaseModel

from .extraction import file_to_documents, records_to_documents
from .index_store import HOSPITAL_ID, ingest_documents, list_all, query_similar

SERVICE_API_KEY = os.environ["SERVICE_API_KEY"]

app = FastAPI(title=f"RAG service - {HOSPITAL_ID}")


def require_api_key(x_api_key: str = Header(...)) -> None:
    if x_api_key != SERVICE_API_KEY:
        raise HTTPException(status_code=401, detail="Invalid API key")


class QueryRequest(BaseModel):
    query: str
    top_k: int = 5
    filters: dict[str, str] | None = None


class IngestRecordsRequest(BaseModel):
    # Replaces every earlier row with the same source (same rule as re-uploading a file).
    source: str
    records: list[dict]


@app.get("/health")
def health() -> dict:
    return {"status": "ok", "hospital_id": HOSPITAL_ID}


@app.post("/ingest", dependencies=[Depends(require_api_key)])
async def ingest(file: UploadFile = File(...)) -> dict:
    content = await file.read()
    if not content:
        raise HTTPException(400, "Empty file")

    documents = file_to_documents(file.filename, content)
    if not documents:
        raise HTTPException(400, "No extractable content found in file")

    count = ingest_documents(documents)
    return {"filename": file.filename, "chunks_stored": count}


@app.post("/ingest-records", dependencies=[Depends(require_api_key)])
def ingest_records(req: IngestRecordsRequest) -> dict:
    documents = records_to_documents(req.source, HOSPITAL_ID, req.records)
    if not documents:
        raise HTTPException(400, "No records with content")
    return {"source": req.source, "chunks_stored": ingest_documents(documents)}


@app.post("/query", dependencies=[Depends(require_api_key)])
def query(req: QueryRequest) -> list[dict]:
    if not req.query.strip():
        raise HTTPException(400, "Query cannot be empty")
    return query_similar(req.query, req.top_k, req.filters)


@app.get("/assets", dependencies=[Depends(require_api_key)])
def assets() -> list[dict]:
    return list_all()
