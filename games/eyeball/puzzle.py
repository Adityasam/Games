"""Daily angles for Eyeball. Everything tunable lives in config.json."""
from __future__ import annotations

import json
import random
from datetime import date
from pathlib import Path

from shared.daily import daily_rng, puzzle_number

CONFIG = json.loads((Path(__file__).parent / "config.json").read_text(encoding="utf-8"))
GAME_ID = CONFIG["game_id"]
EPOCH = date.fromisoformat(CONFIG["epoch"])
ROUNDS = CONFIG["rounds"]


def _allowed(angle: int, taken: list[int]) -> bool:
    avoid = CONFIG["avoid"]
    if any(abs(angle - a) <= avoid["within"] for a in avoid["near"]):
        return False  # right angles and halves are too easy
    return all(abs(angle - t) >= CONFIG["min_gap"] for t in taken)


def start_angle(rng: random.Random, target: int) -> int:
    s = CONFIG["start"]
    choices = [a for a in range(s["min"], s["max"] + 1) if abs(a - target) >= s["min_offset"]]
    return rng.choice(choices)


def make_round(rng: random.Random, band: list[int], taken: list[int] = ()) -> dict:
    lo, hi = band
    target = rng.choice([a for a in range(lo, hi + 1) if _allowed(a, list(taken))])
    return {"target": target, "start": start_angle(rng, target)}


def daily_puzzle(day: date) -> dict:
    rng = daily_rng(GAME_ID, day)
    bands = CONFIG["bands"][:]
    rng.shuffle(bands)  # one angle from each band, in a different order every day
    rounds, taken = [], []
    for band in bands[:ROUNDS]:
        r = make_round(rng, band, taken)
        taken.append(r["target"])
        rounds.append(r)
    return {"puzzle": puzzle_number(day, EPOCH), "date": day.isoformat(), "rounds": rounds}


def practice_round(rng: random.Random | None = None) -> dict:
    rng = rng or random.Random()
    return make_round(rng, rng.choice(CONFIG["bands"]))


def client_config() -> dict:
    return {k: CONFIG[k] for k in ("scoring", "controls")}
