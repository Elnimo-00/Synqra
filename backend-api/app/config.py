import os
import json
from pathlib import Path

CONFIG_DIR = Path(__file__).resolve().parent.parent / "config"


def load_hospitals() -> list[dict]:
    with open(os.environ.get("HOSPITALS_CONFIG") or CONFIG_DIR / "hospitals.json") as f:
        return json.load(f)


def hospital_by_id(hospital_id: str) -> dict | None:
    return next((h for h in load_hospitals() if h["id"] == hospital_id), None)
