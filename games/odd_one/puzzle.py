"""Puzzle generation for Odd One.

Each round sends the client everything it needs to draw: the base style for
every tile, the odd tile's index, and the odd tile's style. The client never
derives the difference itself, so what is tested here is what gets drawn.
"""
from __future__ import annotations

import math
import random
from datetime import date

from shared.daily import daily_rng, puzzle_number

from . import config

EPOCH = date.fromisoformat(config.EPOCH_ISO)
GAME_ID = config.GAME_ID
ROUNDS = len(config.GRID_SIZES)


# --- colour: OKLCH -> sRGB ------------------------------------------------

def oklch_to_linear_srgb(L: float, C: float, h: float) -> tuple[float, float, float]:
    a = C * math.cos(math.radians(h))
    b = C * math.sin(math.radians(h))
    l_ = L + 0.3963377774 * a + 0.2158037573 * b
    m_ = L - 0.1055613458 * a - 0.0638541728 * b
    s_ = L - 0.0894841775 * a - 1.2914855480 * b
    l, m, s = l_ ** 3, m_ ** 3, s_ ** 3
    return (
        4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
        -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
        -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s,
    )


def in_srgb_gamut(L: float, C: float, h: float, tol: float = 1e-7) -> bool:
    return all(-tol <= v <= 1 + tol for v in oklch_to_linear_srgb(L, C, h))


def oklch_to_rgb8(L: float, C: float, h: float) -> tuple[int, int, int]:
    def encode(v: float) -> int:
        v = min(1.0, max(0.0, v))
        v = 12.92 * v if v <= 0.0031308 else 1.055 * v ** (1 / 2.4) - 0.055
        return round(v * 255)
    return tuple(encode(v) for v in oklch_to_linear_srgb(L, C, h))  # type: ignore[return-value]


def rgb_hex(rgb: tuple[int, int, int]) -> str:
    return "#{:02x}{:02x}{:02x}".format(*rgb)


def _color(L: float, C: float, h: float) -> dict:
    return {"oklch": [round(L, 4), round(C, 4), round(h, 2)], "hex": rgb_hex(oklch_to_rgb8(L, C, h))}


def _shape_color(rng: random.Random) -> dict:
    while True:
        h = rng.uniform(0, 360)
        if in_srgb_gamut(config.COLOR_LIGHTNESS, config.COLOR_CHROMA, h):
            return _color(config.COLOR_LIGHTNESS, config.COLOR_CHROMA, h)


# --- rounds ------------------------------------------------------------------

def _signed(rng: random.Random, amount: float) -> float:
    return amount if rng.random() < 0.5 else -amount


def _round(rng: random.Random, kind: str, i: int) -> dict:
    grid = config.GRID_SIZES[i]
    amount = config.AMOUNTS[kind][i]
    base = {
        "shape": "arrow" if kind == "rotation" else "square",
        "color": None,
        "size": config.SHAPE_SIZE,
        "radius": config.DEFAULT_RADIUS,
        "rotation": 0.0,
    }

    if kind == "shade":
        for _ in range(1000):
            h = rng.uniform(0, 360)
            L = rng.uniform(*config.SHADE_LIGHTNESS)
            delta = _signed(rng, amount)
            C = next((c for c in _chromas() if in_srgb_gamut(L, c, h) and in_srgb_gamut(L + delta, c, h)), None)
            if C is None:
                continue
            base_c, odd_c = _color(L, C, h), _color(L + delta, C, h)
            if base_c["hex"] != odd_c["hex"]:
                break
        else:  # pragma: no cover - config makes this unreachable
            raise RuntimeError("no distinguishable shade pair")
        base["color"] = base_c
        odd = {**base, "color": odd_c}
    else:
        base["color"] = _shape_color(rng)
        if kind == "rotation":
            base["rotation"] = round(rng.uniform(0, 360), 2)
            delta = _signed(rng, amount)
            odd = {**base, "rotation": round(base["rotation"] + delta, 2)}
        elif kind == "size":
            base["size"] = round(rng.uniform(*config.SIZE_BASE), 4)
            delta = _signed(rng, amount)
            odd = {**base, "size": round(base["size"] * (1 + delta), 4)}
        elif kind == "corners":
            base["radius"] = round(rng.uniform(*config.CORNER_BASE), 4)
            delta = _signed(rng, amount)
            if not 0 <= base["radius"] + delta <= 0.5:
                delta = -delta
            odd = {**base, "radius": round(base["radius"] + delta, 4)}
        else:
            raise ValueError(f"unknown type {kind!r}")

    return {
        "grid": grid,
        "odd_index": rng.randrange(grid * grid),
        "base": base,
        "odd": odd,
        "difference": round(delta, 4),
    }


def _chromas() -> list[float]:
    hi, lo = config.SHADE_CHROMA[1], config.SHADE_CHROMA[0]
    return [hi - (hi - lo) * k / 5 for k in range(6)]


def type_for(number: int) -> str:
    return config.TYPES[(number - 1) % len(config.TYPES)]


def build_puzzle(rng: random.Random, kind: str) -> dict:
    return {"type": kind, "rounds": [_round(rng, kind, i) for i in range(ROUNDS)]}


def daily_puzzle(day: date) -> dict:
    number = puzzle_number(day, EPOCH)
    return {
        "game": GAME_ID,
        "puzzle": number,
        "date": day.isoformat(),
        **build_puzzle(daily_rng(GAME_ID, day), type_for(number)),
    }


def practice_puzzle(kind: str | None = None, rng: random.Random | None = None) -> dict:
    rng = rng or random.Random()
    return build_puzzle(rng, kind if kind in config.TYPES else rng.choice(config.TYPES))
