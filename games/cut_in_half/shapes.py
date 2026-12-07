"""Shape generation for Cut It in Half.

Every shape is a simple polygon in normalized 0-1 coordinates, with its
centroid at (0.5, 0.5) and area TARGET_AREA, so rounds feel the same size.
Concave/irregular shapes are star-shaped around their origin with strictly
increasing angles, which makes them simple by construction; is_simple() is
still checked after rounding as a guard.
"""
from __future__ import annotations

import math
import random
from datetime import date

from shared.daily import daily_rng, puzzle_number

GAME_ID = "cut-in-half"
EPOCH = date(2026, 12, 7)  # puzzle #1
DIFFICULTIES = ("convex", "concave", "irregular")
MIN_REFLEX = {"convex": 0, "concave": 1, "irregular": 3}
TARGET_AREA = 0.24
MARGIN = 0.05
DECIMALS = 4
EPS = 1e-12

Point = tuple[float, float]


# --- geometry -------------------------------------------------------------

def signed_area(poly: list[Point]) -> float:
    s = 0.0
    n = len(poly)
    for i in range(n):
        x0, y0 = poly[i]
        x1, y1 = poly[(i + 1) % n]
        s += x0 * y1 - x1 * y0
    return s / 2


def area(poly: list[Point]) -> float:
    return abs(signed_area(poly))


def centroid(poly: list[Point]) -> Point:
    a = signed_area(poly)
    cx = cy = 0.0
    n = len(poly)
    for i in range(n):
        x0, y0 = poly[i]
        x1, y1 = poly[(i + 1) % n]
        c = x0 * y1 - x1 * y0
        cx += (x0 + x1) * c
        cy += (y0 + y1) * c
    return cx / (6 * a), cy / (6 * a)


def _cross(o: Point, a: Point, b: Point) -> float:
    return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])


def reflex_count(poly: list[Point]) -> int:
    orient = 1 if signed_area(poly) > 0 else -1
    n = len(poly)
    return sum(
        1 for i in range(n)
        if _cross(poly[i - 1], poly[i], poly[(i + 1) % n]) * orient < -EPS
    )


def is_convex(poly: list[Point]) -> bool:
    return reflex_count(poly) == 0


def convex_hull(points: list[Point]) -> list[Point]:
    pts = sorted(set(points))
    if len(pts) < 3:
        return pts

    def half(seq):
        out: list[Point] = []
        for p in seq:
            while len(out) >= 2 and _cross(out[-2], out[-1], p) <= 0:
                out.pop()
            out.append(p)
        return out

    lower, upper = half(pts), half(reversed(pts))
    return lower[:-1] + upper[:-1]


def _orientation(a: Point, b: Point, c: Point) -> int:
    v = _cross(a, b, c)
    return 0 if abs(v) < EPS else (1 if v > 0 else -1)


def _on_segment(a: Point, b: Point, p: Point) -> bool:
    return (min(a[0], b[0]) - EPS <= p[0] <= max(a[0], b[0]) + EPS
            and min(a[1], b[1]) - EPS <= p[1] <= max(a[1], b[1]) + EPS)


def segments_intersect(p1: Point, p2: Point, q1: Point, q2: Point) -> bool:
    o1, o2 = _orientation(p1, p2, q1), _orientation(p1, p2, q2)
    o3, o4 = _orientation(q1, q2, p1), _orientation(q1, q2, p2)
    if o1 != o2 and o3 != o4:
        return True
    return ((o1 == 0 and _on_segment(p1, p2, q1)) or (o2 == 0 and _on_segment(p1, p2, q2))
            or (o3 == 0 and _on_segment(q1, q2, p1)) or (o4 == 0 and _on_segment(q1, q2, p2)))


def is_simple(poly: list[Point]) -> bool:
    """No repeated vertices, no zero area, no crossing or touching edges."""
    n = len(poly)
    if n < 3 or len({tuple(p) for p in poly}) != n or area(poly) < EPS:
        return False
    for i in range(n):
        a, b = poly[i], poly[(i + 1) % n]
        for j in range(i + 1, n):
            c, d = poly[j], poly[(j + 1) % n]
            if j == i + 1 or (i == 0 and j == n - 1):
                # Adjacent edges share one vertex; they must not fold back onto each other.
                prev, shared, nxt = (a, b, d) if j == i + 1 else (c, a, b)
                folds = (_orientation(prev, shared, nxt) == 0 and
                         (prev[0] - shared[0]) * (nxt[0] - shared[0])
                         + (prev[1] - shared[1]) * (nxt[1] - shared[1]) > 0)
                if folds:
                    return False
            elif segments_intersect(a, b, c, d):
                return False
    return True


# --- raw shape builders (arbitrary scale, centered near origin) -----------

def _angles(rng: random.Random, n: int, jitter: float) -> list[float]:
    # jitter < 0.5 keeps angles strictly increasing => star polygon is simple.
    step = 2 * math.pi / n
    start = rng.uniform(0, 2 * math.pi)
    return [start + step * (i + rng.uniform(-jitter, jitter)) for i in range(n)]


def _polar(angles: list[float], radii: list[float]) -> list[Point]:
    return [(r * math.cos(t), r * math.sin(t)) for t, r in zip(angles, radii)]


def _linear(rng: random.Random, pts: list[Point], max_stretch: float, max_shear: float) -> list[Point]:
    # Invertible linear map: keeps a simple polygon simple.
    sx = rng.uniform(1, max_stretch)
    sh = rng.uniform(-max_shear, max_shear)
    rot = rng.uniform(0, 2 * math.pi)
    c, s = math.cos(rot), math.sin(rot)
    out = []
    for x, y in pts:
        x, y = x * sx + sh * y, y
        out.append((x * c - y * s, x * s + y * c))
    return out


def _convex(rng: random.Random) -> list[Point] | None:
    n = rng.randint(5, 7)
    pts = _polar(_angles(rng, n, 0.35), [rng.uniform(0.8, 1.2) for _ in range(n)])
    hull = convex_hull(_linear(rng, pts, 1.6, 0.4))
    return hull if len(hull) >= 5 else None


def _concave(rng: random.Random) -> list[Point]:
    n = rng.randint(8, 11)
    radii = [rng.uniform(0.85, 1.15) for _ in range(n)]
    for i in rng.sample(range(n), rng.randint(2, 3)):
        radii[i] *= rng.uniform(0.35, 0.55)
    return _linear(rng, _polar(_angles(rng, n, 0.3), radii), 1.4, 0.3)


def _irregular(rng: random.Random) -> list[Point]:
    n = rng.randint(16, 24)
    angles = _angles(rng, n, 0.4)
    harmonics = [(k, rng.uniform(0.05, 0.22), rng.uniform(0, 2 * math.pi))
                 for k in rng.sample(range(2, 7), 3)]
    radii = []
    for t in angles:
        r = 1 + sum(a * math.cos(k * t + ph) for k, a, ph in harmonics)
        r *= rng.uniform(0.8, 1.2)
        if rng.random() < 0.25:
            r *= rng.uniform(0.4, 0.65)  # deep notch
        radii.append(max(0.2, r))
    return _linear(rng, _polar(angles, radii), 1.5, 0.5)


BUILDERS = {"convex": _convex, "concave": _concave, "irregular": _irregular}


def _normalize(pts: list[Point]) -> list[Point] | None:
    a = signed_area(pts)
    if abs(a) < 1e-9:
        return None
    if a < 0:
        pts = pts[::-1]
        a = -a
    cx, cy = centroid(pts)
    s = math.sqrt(TARGET_AREA / a)
    out = [(round((x - cx) * s + 0.5, DECIMALS), round((y - cy) * s + 0.5, DECIMALS)) for x, y in pts]
    if any(not (MARGIN <= v <= 1 - MARGIN) for p in out for v in p):
        return None  # too elongated to fit; caller retries
    return out if is_simple(out) else None


# --- public API ------------------------------------------------------------

def generate_shape(rng: random.Random, difficulty: str) -> list[list[float]]:
    build = BUILDERS[difficulty]
    for _ in range(1000):
        raw = build(rng)
        if raw is None:
            continue
        poly = _normalize(raw)
        if poly is None:
            continue
        reflex = reflex_count(poly)
        if difficulty == "convex" and reflex:
            continue
        if reflex < MIN_REFLEX[difficulty]:
            continue
        return [list(p) for p in poly]
    raise RuntimeError(f"could not generate a {difficulty} shape")


def daily_puzzle(day: date) -> dict:
    rng = daily_rng(GAME_ID, day)
    return {
        "game": GAME_ID,
        "puzzle": puzzle_number(day, EPOCH),
        "date": day.isoformat(),
        "shapes": [{"difficulty": d, "points": generate_shape(rng, d)} for d in DIFFICULTIES],
    }
