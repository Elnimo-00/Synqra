import json
import os
from pathlib import Path

CONFIG_DIR = Path(__file__).resolve().parent.parent.parent / "config"

POLL_INTERVAL_SECONDS = int(os.environ.get("POLL_INTERVAL_SECONDS", "30"))
# Signal agent runs far less often: each cycle is a Claude conversation + several Tavily searches.
SIGNAL_POLL_INTERVAL_SECONDS = int(os.environ.get("SIGNAL_POLL_INTERVAL_SECONDS", "1800"))


def load_hospitals() -> list[dict]:
    with open(os.environ.get("HOSPITALS_CONFIG") or CONFIG_DIR / "hospitals.json") as f:
        return json.load(f)


def load_par_levels() -> dict[str, float]:
    with open(CONFIG_DIR / "par_levels.json") as f:
        return json.load(f)
