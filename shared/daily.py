"""Shared helpers for daily puzzles: UTC day, puzzle numbering and seeding."""
from __future__ import annotations

import random
from datetime import date, datetime, timezone


def utc_today() -> date:
    return datetime.now(timezone.utc).date()


def puzzle_number(day: date, epoch: date) -> int:
    """Puzzle #1 is the game's launch day (its epoch)."""
    return (day - epoch).days + 1


def pool_pick(game_id: str, key: str, number: int, size: int) -> int:
    """Index into a fixed pool of `size` items for puzzle `number`.

    Each pass through the pool uses its own seeded shuffle, so nothing repeats
    until every item has been used once.
    """
    cycle, position = divmod(number - 1, size)
    order = list(range(size))
    random.Random(f"{game_id}:{key}:{cycle}").shuffle(order)
    return order[position]


def daily_rng(game_id: str, day: date) -> random.Random:
    """Deterministic RNG for one game on one UTC date.

    String seeds are hashed with SHA-512 by `random`, so this is stable
    across processes and machines (unlike `hash()`).
    """
    return random.Random(f"{game_id}:{day.isoformat()}")
