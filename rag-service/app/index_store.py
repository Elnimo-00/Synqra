import os
import uuid

from sqlalchemy import create_engine, text
from sqlalchemy.exc import ProgrammingError

from llama_index.core import Document, VectorStoreIndex
from llama_index.core.vector_stores import ExactMatchFilter, MetadataFilters
from llama_index.embeddings.voyageai import VoyageEmbedding
from llama_index.vector_stores.postgres import PGVectorStore

HOSPITAL_ID = os.environ["HOSPITAL_ID"]
EMBED_DIM = int(os.environ.get("EMBED_DIM", "1024"))

embed_model = VoyageEmbedding(
    model_name=os.environ.get("EMBED_MODEL", "voyage-3"),
    voyage_api_key=os.environ["VOYAGE_API_KEY"],
)

PG_PARAMS = dict(
    database=os.environ.get("PGDATABASE", "rag"),
    host=os.environ.get("PGHOST", "localhost"),
    password=os.environ["PGPASSWORD"],
    port=os.environ.get("PGPORT", "5432"),
    user=os.environ.get("PGUSER", "rag"),
)
TABLE_NAME = f"asset_chunks_{HOSPITAL_ID}".replace("-", "_").lower()

vector_store = PGVectorStore.from_params(
    **PG_PARAMS,
    table_name=TABLE_NAME,
    embed_dim=EMBED_DIM,
)

index = VectorStoreIndex.from_vector_store(vector_store, embed_model=embed_model)


# Plain SQL engine for the direct-table reads/deletes. PGVectorStore stores rows in "data_<table_name>".
_engine = create_engine(
    "postgresql+psycopg2://{user}:{password}@{host}:{port}/{database}".format(**PG_PARAMS)
)
# Keys LlamaIndex adds to metadata_ for its own bookkeeping, not ingested fields.
_INTERNAL_KEYS = {"document_id", "doc_id", "ref_doc_id", "ingest_batch"}


def _public_metadata(meta: dict | None) -> dict:
    return {k: v for k, v in (meta or {}).items() if not k.startswith("_") and k not in _INTERNAL_KEYS}


def ingest_documents(documents: list[Document]) -> int:
    # One batched insert, not index.insert() per document: insert() embeds each
    # document in its own Voyage request, so a 50-row CSV became 50 API calls.
    # extraction.py already produces chunk-sized Documents (one per CSV row, or
    # pre-chunked PDF/text), so skipping the node parser here loses nothing.
    if not documents:
        return 0
    # Re-uploading a file replaces that file's earlier rows instead of stacking
    # duplicates. The new rows go in first, tagged with a fresh batch id, then older
    # rows from the same filename are deleted. If embedding fails partway, nothing new
    # is inserted and the previous version stays intact.
    batch = uuid.uuid4().hex
    for doc in documents:
        doc.metadata["ingest_batch"] = batch
        doc.excluded_embed_metadata_keys.append("ingest_batch")
        doc.excluded_llm_metadata_keys.append("ingest_batch")
    index.insert_nodes(documents)
    filenames = {d.metadata.get("source_filename") for d in documents} - {None}
    with _engine.begin() as conn:
        for fname in filenames:
            conn.execute(
                text(
                    f'DELETE FROM "data_{TABLE_NAME}" '
                    "WHERE metadata_->>'source_filename' = :f "
                    "AND COALESCE(metadata_->>'ingest_batch', '') <> :b"
                ),
                {"f": fname, "b": batch},
            )
    return len(documents)


def query_similar(text: str, top_k: int = 5, filters: dict[str, str] | None = None) -> list[dict]:
    # filters: exact-match on metadata keys, e.g. {"source_filename": "central-inventory"} so
    # rows from older CSV uploads (no inventory_id) don't take up top_k slots.
    kwargs = {}
    if filters:
        kwargs["filters"] = MetadataFilters(
            filters=[ExactMatchFilter(key=k, value=v) for k, v in filters.items()]
        )
    retriever = index.as_retriever(similarity_top_k=top_k, **kwargs)
    nodes = retriever.retrieve(text)
    return [
        {
            "content": n.node.get_content(),
            "score": n.score,
            "metadata": _public_metadata(n.node.metadata),
        }
        for n in nodes
    ]


def list_all(limit: int = 5000) -> list[dict]:
    # Reads the table directly instead of going through the retriever. The retriever
    # only does similarity search, so it had to embed a dummy query on every call:
    # one Voyage request per /assets hit, and the Analysis agent polls this endpoint
    # for every hospital, every cycle. A direct read needs no embedding call.
    try:
        with _engine.connect() as conn:
            rows = conn.execute(
                text(f'SELECT text, metadata_ FROM "data_{TABLE_NAME}" ORDER BY id LIMIT :limit'),
                {"limit": limit},
            ).all()
    except ProgrammingError:
        return []  # table not created yet, meaning nothing has been ingested
    return [
        {
            "content": content,
            "metadata": _public_metadata(meta),
        }
        for content, meta in rows
    ]
