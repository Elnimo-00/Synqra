import os

from llama_index.core import Document, VectorStoreIndex
from llama_index.embeddings.voyageai import VoyageEmbedding
from llama_index.vector_stores.postgres import PGVectorStore

HOSPITAL_ID = os.environ["HOSPITAL_ID"]
EMBED_DIM = int(os.environ.get("EMBED_DIM", "1024"))

embed_model = VoyageEmbedding(
    model_name=os.environ.get("EMBED_MODEL", "voyage-3"),
    voyage_api_key=os.environ["VOYAGE_API_KEY"],
)

vector_store = PGVectorStore.from_params(
    database=os.environ.get("PGDATABASE", "rag"),
    host=os.environ.get("PGHOST", "localhost"),
    password=os.environ["PGPASSWORD"],
    port=os.environ.get("PGPORT", "5432"),
    user=os.environ.get("PGUSER", "rag"),
    table_name=f"asset_chunks_{HOSPITAL_ID}".replace("-", "_"),
    embed_dim=EMBED_DIM,
)

index = VectorStoreIndex.from_vector_store(vector_store, embed_model=embed_model)


def ingest_documents(documents: list[Document]) -> int:
    for doc in documents:
        index.insert(doc)
    return len(documents)


def query_similar(text: str, top_k: int = 5) -> list[dict]:
    retriever = index.as_retriever(similarity_top_k=top_k)
    nodes = retriever.retrieve(text)
    return [
        {
            "content": n.node.get_content(),
            "score": n.score,
            "metadata": n.node.metadata,
        }
        for n in nodes
    ]


def list_all(limit: int = 500) -> list[dict]:
    # The retriever interface is similarity-search only, not a "list everything" API.
    # A generic always-relevant query with a high top_k pulls the whole store at our
    # hackathon-scale data sizes, which is all the analysis agent needs.
    retriever = index.as_retriever(similarity_top_k=limit)
    nodes = retriever.retrieve("hospital asset inventory item")
    return [{"content": n.node.get_content(), "metadata": n.node.metadata} for n in nodes]
