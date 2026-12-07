"""Loads config.json: the single file for Shadow Match thresholds and difficulty values."""
import json
from datetime import date
from pathlib import Path

HERE = Path(__file__).parent
CONFIG = json.loads((HERE / "config.json").read_text(encoding="utf-8"))

GAME_ID = CONFIG["game_id"]
EPOCH = date.fromisoformat(CONFIG["epoch"])
DIFFICULTIES = tuple(CONFIG["difficulties"])  # easy, medium, hard
RASTER = CONFIG["raster"]
REJECTION = CONFIG["rejection"]

POOL_FILE = HERE / "data" / "pool.json"
EXCLUDED_FILE = HERE / "data" / "excluded.json"


def client_config() -> dict:
    """The part of the config the browser needs."""
    return {k: CONFIG[k] for k in ("raster", "scoring", "timing", "controls")}
