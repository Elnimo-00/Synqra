import json
import os
from pathlib import Path

CONFIG_DIR = Path(__file__).resolve().parent.parent.parent / "config"

POLL_INTERVAL_SECONDS = int(os.environ.get("POLL_INTERVAL_SECONDS", "30"))
APPROVAL_TIMEOUT_SECONDS = int(os.environ.get("APPROVAL_TIMEOUT_SECONDS", "600"))
DEFICIT_TIMEOUT_SECONDS = int(os.environ.get("DEFICIT_TIMEOUT_SECONDS", "900"))


def load_hospitals() -> list[dict]:
    with open(CONFIG_DIR / "hospitals.json") as f:
        return json.load(f)


def load_par_levels() -> dict[str, float]:
    with open(CONFIG_DIR / "par_levels.json") as f:
        return json.load(f)
