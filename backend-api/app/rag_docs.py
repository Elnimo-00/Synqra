"""Builds the RAG documents for inventory rows -- one shape for the live sync (matching.py)
and for the hospital-db image snapshots (`python -m app.rag_docs <hospital_id>`)."""

import json
import sys

from .seed import ALIASES, ITEMS, inventory_rows, item_rows


def inventory_record(inventory_id, item_id, name, category, unit, quantity) -> dict:
    alias = ALIASES.get(name)
    return {
        "content": f"{name}{' (' + alias + ')' if alias else ''}. Category: {category}. "
                   f"{quantity} {unit} available.",
        "metadata": {
            "inventory_id": inventory_id,
            "item_id": item_id,
            "item_name": name,
            "category": category,
            "unit": unit,
            # Snapshot only -- matching always re-reads the real number from Postgres.
            "quantity_available": quantity,
        },
    }


def seed_records(hospital_id: str) -> list[dict]:
    """Records for a hospital's *seed* inventory, without touching any database."""
    items = {i: (name, cat, unit) for i, name, cat, unit in item_rows()}
    return [
        inventory_record(inv_id, item_id, *items[item_id], qty)
        for inv_id, hid, item_id, qty in inventory_rows()
        if hid == hospital_id
    ]


if __name__ == "__main__":
    json.dump(seed_records(sys.argv[1]), sys.stdout, indent=1)
