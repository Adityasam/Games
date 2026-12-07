"""Python mirror of static/silhouette.js, used to build and validate the puzzle pool.

Keep the two in step: same rotation, hull and scanline rules. Masks are Python
ints with one bit per cell (bit r * size + i), so overlap is a popcount.
The Node tests re-check the pool's start overlaps with the JS code.
"""
from __future__ import annotations

import math

from .config import RASTER

RAD = math.pi / 180


def centroid(cubes):
    n = len(cubes)
    return [sum(c[k] for c in cubes) / n for k in range(3)]


def _hull(points):
    pts = sorted(points)

    def cross(o, a, b):
        return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])

    def half(seq):
        out = []
        for p in seq:
            while len(out) >= 2 and cross(out[-2], out[-1], p) <= 0:
                out.pop()
            out.append(p)
        return out

    lower, upper = half(pts), half(list(reversed(pts)))
    return lower[:-1] + upper[:-1]


def project_cubes(cubes, yaw, pitch):
    y = (yaw % 360) * RAD
    p = max(-90.0, min(90.0, pitch)) * RAD
    cy, sy, cp, sp = math.cos(y), math.sin(y), math.cos(p), math.sin(p)
    c = centroid(cubes)
    polys = []
    for cube in cubes:
        corners = []
        for dx in (-0.5, 0.5):
            for dy in (-0.5, 0.5):
                for dz in (-0.5, 0.5):
                    X, Y, Z = cube[0] - c[0] + dx, cube[1] - c[1] + dy, cube[2] - c[2] + dz
                    corners.append((cy * X + sy * Z, sp * sy * X + cp * Y - sp * cy * Z))
        polys.append(_hull(corners))
    return polys


def rasterize(polygons, size=RASTER["size"], extent=RASTER["extent"]) -> int:
    h = 2 * extent / size
    rows = [0] * size
    for poly in polygons:
        ys = [v[1] for v in poly]
        r0 = max(0, math.ceil((extent - max(ys)) / h - 0.5))
        r1 = min(size - 1, math.floor((extent - min(ys)) / h - 0.5))
        n = len(poly)
        for r in range(r0, r1 + 1):
            yc = extent - (r + 0.5) * h
            xl, xr = math.inf, -math.inf
            for k in range(n):
                a, b = poly[k], poly[(k + 1) % n]
                if (a[1] <= yc < b[1]) or (b[1] <= yc < a[1]):
                    x = a[0] + (yc - a[1]) * (b[0] - a[0]) / (b[1] - a[1])
                    xl, xr = min(xl, x), max(xr, x)
            if xl > xr:
                continue
            i0 = max(0, math.ceil((xl + extent) / h - 0.5))
            i1 = min(size - 1, math.floor((xr + extent) / h - 0.5))
            if i0 <= i1:
                rows[r] |= ((1 << (i1 - i0 + 1)) - 1) << i0
    mask = 0
    for r, bits in enumerate(rows):
        if bits:
            mask |= bits << (r * size)
    return mask


def shadow_mask(cubes, yaw, pitch) -> int:
    return rasterize(project_cubes(cubes, yaw, pitch))


def overlap(a: int, b: int) -> float:
    union = (a | b).bit_count()
    return (a & b).bit_count() / union if union else 1.0


def max_radius(cubes) -> float:
    """Farthest cube corner from the rotation centre: bounds the shadow at any angle."""
    c = centroid(cubes)
    return max(
        math.sqrt(sum((abs(cube[k] - c[k]) + 0.5) ** 2 for k in range(3)))
        for cube in cubes
    )
