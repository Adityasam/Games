"""Daily and practice puzzle selection from the pre-generated pool."""
from __future__ import annotations

import json
import random
from datetime import date, timedelta
from functools import lru_cache

from shared.daily import pool_pick, puzzle_number

from .config import CONFIG, DIFFICULTIES, EPOCH, EXCLUDED_FILE, GAME_ID, POOL_FILE, client_config


@lru_cache(maxsize=1)
def _pool_cached(mtime: float) -> dict:
    return json.loads(POOL_FILE.read_text(encoding="utf-8"))


def load_pool() -> dict:
    return _pool_cached(POOL_FILE.stat().st_mtime)


def load_excluded() -> set[str]:
    if not EXCLUDED_FILE.exists():
        return set()
    return set(json.loads(EXCLUDED_FILE.read_text(encoding="utf-8")))


def save_excluded(ids: set[str]) -> None:
    EXCLUDED_FILE.write_text(json.dumps(sorted(ids), indent=1) + "\n", encoding="utf-8")


def playable(difficulty: str) -> list[dict]:
    """Pool for one difficulty, minus puzzles marked bad on the preview page."""
    excluded = load_excluded()
    return [p for p in load_pool()["puzzles"][difficulty] if p["id"] not in excluded]


def _public(p: dict) -> dict:
    return {k: p[k] for k in ("id", "difficulty", "cubes", "target", "start")}


def rounds_for(number: int) -> list[dict]:
    rounds = []
    for d in DIFFICULTIES:
        items = playable(d)
        rounds.append(_public(items[pool_pick(GAME_ID, d, number, len(items))]))
    return rounds


def daily_puzzle(day: date) -> dict:
    number = puzzle_number(day, EPOCH)
    return {
        "game": GAME_ID,
        "puzzle": number,
        "date": day.isoformat(),
        "config": client_config(),
        "rounds": rounds_for(number),
    }


def reserved_ids(day: date) -> set[str]:
    """Today's puzzles and the next N days': never handed out in practice."""
    start = puzzle_number(day, EPOCH)
    days = CONFIG["practice_exclude_days"]
    return {r["id"] for n in range(start, start + days + 1) for r in rounds_for(n)}


def practice_round(day: date, difficulty: str | None = None, rng: random.Random | None = None) -> dict:
    rng = rng or random.Random()
    difficulty = difficulty if difficulty in DIFFICULTIES else rng.choice(DIFFICULTIES)
    reserved = reserved_ids(day)
    choices = [p for p in playable(difficulty) if p["id"] not in reserved]
    return {"config": client_config(), "round": _public(rng.choice(choices))}


def find(puzzle_id: str) -> dict | None:
    for items in load_pool()["puzzles"].values():
        for p in items:
            if p["id"] == puzzle_id:
                return p
    return None


def schedule_date(number: int) -> date:
    return EPOCH + timedelta(days=number - 1)
