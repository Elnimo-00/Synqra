import csv
import io

from llama_index.core import Document
from pypdf import PdfReader

QUANTITY_KEYS = ("quantity", "qty", "amount", "count")
UNIT_KEYS = ("unit", "units", "uom")
CATEGORY_KEYS = ("category", "type", "item_type")


def file_to_documents(filename: str, content: bytes) -> list[Document]:
    lower = filename.lower()
    if lower.endswith(".csv"):
        return _csv_to_documents(filename, content)
    if lower.endswith(".pdf"):
        return _chunk_text_to_documents(filename, _pdf_to_text(content))
    return _chunk_text_to_documents(filename, content.decode("utf-8", errors="ignore"))


def _pdf_to_text(content: bytes) -> str:
    reader = PdfReader(io.BytesIO(content))
    return "\n".join(page.extract_text() or "" for page in reader.pages)


def _first_matching(row: dict, keys: tuple[str, ...]) -> str | None:
    lowered = {k.lower(): v for k, v in row.items()}
    for key in keys:
        if key in lowered and lowered[key]:
            return lowered[key]
    return None


def _csv_to_documents(filename: str, content: bytes) -> list[Document]:
    text = content.decode("utf-8", errors="ignore")
    reader = csv.DictReader(io.StringIO(text))
    docs = []
    for i, row in enumerate(reader):
        description = ", ".join(f"{k}: {v}" for k, v in row.items() if v)
        if not description:
            continue
        docs.append(
            Document(
                text=description,
                metadata={
                    "source_filename": filename,
                    "row_index": i,
                    "quantity": _first_matching(row, QUANTITY_KEYS),
                    "unit": _first_matching(row, UNIT_KEYS),
                    "category": _first_matching(row, CATEGORY_KEYS),
                },
            )
        )
    return docs


def _chunk_text_to_documents(
    filename: str, text: str, size: int = 800, overlap: int = 100
) -> list[Document]:
    text = text.strip()
    docs = []
    start = 0
    i = 0
    while start < len(text):
        chunk = text[start : start + size]
        docs.append(
            Document(
                text=chunk,
                metadata={"source_filename": filename, "chunk_index": i},
            )
        )
        start += size - overlap
        i += 1
    return docs
