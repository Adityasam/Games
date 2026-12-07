"""Builds the Shadow Match puzzle pool (run scripts/generate_shadow_pool.py).

A puzzle is a connected group of unit cubes plus a target and a start rotation.
Rejection rules (thresholds in config.json):
  * boring objects: shadows barely change across the sampled rotations
  * easy starts: start shadow already overlaps the target by more than the limit
  * near-duplicates: a target shadow too close to one already in the pool, or
    the same object (up to rotation) used more than max_puzzles_per_shape times
"""
from __future__ import annotations

import itertools
import random
from collections import Counter

from .config import CONFIG, DIFFICULTIES, REJECTION
from .projection import max_radius, overlap, shadow_mask

STEPS = [(1, 0, 0), (-1, 0, 0), (0, 1, 0), (0, -1, 0), (0, 0, 1), (0, 0, -1)]


def is_connected(cubes) -> bool:
    cells = {tuple(c) for c in cubes}
    if len(cells) != len(cubes):
        return False
    seen, todo = set(), [next(iter(cells))]
    while todo:
        c = todo.pop()
        if c in seen:
            continue
        seen.add(c)
        todo += [n for d in STEPS if (n := (c[0] + d[0], c[1] + d[1], c[2] + d[2])) in cells]
    return seen == cells


def _det(m) -> int:
    return (m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1])
            - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0])
            + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]))


# The 24 rotations of the cube as signed permutation matrices.
ROTATIONS = [
    m for perm in itertools.permutations(range(3)) for signs in itertools.product((1, -1), repeat=3)
    if _det(m := [[signs[r] if perm[r] == c else 0 for c in range(3)] for r in range(3)]) == 1
]


def _normalized(cells):
    lo = [min(c[k] for c in cells) for k in range(3)]
    return tuple(sorted(tuple(c[k] - lo[k] for k in range(3)) for c in cells))


def canonical(cubes) -> tuple:
    """Same value for any two objects that are rotations of each other."""
    return min(
        _normalized([tuple(sum(m[r][k] * c[k] for k in range(3)) for r in range(3)) for c in cubes])
        for m in ROTATIONS
    )


def box_size(cubes) -> int:
    return max(max(c[k] for c in cubes) - min(c[k] for c in cubes) + 1 for k in range(3))


def grow(rng: random.Random, n: int, box: int) -> list[list[int]]:
    cells = {(0, 0, 0)}
    while len(cells) < n:
        base = rng.choice(sorted(cells))
        d = rng.choice(STEPS)
        cand = (base[0] + d[0], base[1] + d[1], base[2] + d[2])
        if cand not in cells and box_size(cells | {cand}) <= box:
            cells.add(cand)
    return [list(c) for c in canonical(cells)]


def variation(cubes) -> float:
    """Mean overlap between shadows at the sampled rotations (high = boring)."""
    masks = [shadow_mask(cubes, y, p) for y, p in REJECTION["variation_rotations"]]
    pairs = list(itertools.combinations(masks, 2))
    return sum(overlap(a, b) for a, b in pairs) / len(pairs)


def pick_start(rng: random.Random, cubes, target_mask: int):
    lo, hi = CONFIG["start_pitch"]
    for _ in range(REJECTION["start_attempts"]):
        start = [rng.randrange(360), rng.randint(lo, hi)]
        ov = overlap(target_mask, shadow_mask(cubes, *start))
        if ov <= REJECTION["start_overlap_max"]:
            return start, ov
    return None, None


def build_difficulty(rng: random.Random, difficulty: str, count: int) -> list[dict]:
    lo, hi = CONFIG["difficulties"][difficulty]["cubes"]
    per_shape = CONFIG["pool"]["max_puzzles_per_shape"]
    shape_uses: Counter = Counter()
    boring: dict[tuple, float] = {}
    targets: list[int] = []
    puzzles: list[dict] = []
    attempts = 0
    while len(puzzles) < count:
        attempts += 1
        if attempts > 200_000:
            raise RuntimeError(f"{difficulty}: only {len(puzzles)} puzzles; loosen config.json")
        cubes = grow(rng, rng.randint(lo, hi), CONFIG["box"])
        key = tuple(map(tuple, cubes))
        if shape_uses[key] >= per_shape or max_radius(cubes) > CONFIG["max_radius"]:
            continue
        if key not in boring:
            boring[key] = variation(cubes)
        if boring[key] > REJECTION["variation_max_mean_overlap"]:
            continue
        tlo, thi = CONFIG["target_pitch"]
        target = [rng.randrange(360), rng.randint(tlo, thi)]
        tmask = shadow_mask(cubes, *target)
        if any(overlap(tmask, m) > REJECTION["near_duplicate_overlap"] for m in targets):
            continue
        start, start_ov = pick_start(rng, cubes, tmask)
        if start is None:
            continue
        shape_uses[key] += 1
        targets.append(tmask)
        puzzles.append({
            "id": f"{difficulty}-{len(puzzles) + 1:03d}",
            "difficulty": difficulty,
            "cubes": cubes,
            "target": target,
            "start": start,
            "start_overlap": round(start_ov, 4),
            "variation": round(boring[key], 4),
        })
    return puzzles


def build_pool(seed: str | None = None, count: int | None = None) -> dict:
    seed = seed or CONFIG["pool"]["seed"]
    count = count or CONFIG["pool"]["target_per_difficulty"]
    rng = random.Random(seed)
    return {
        "seed": seed,
        "raster": CONFIG["raster"],
        "puzzles": {d: build_difficulty(rng, d, count) for d in DIFFICULTIES},
    }
