import random
from datetime import date, timedelta

import pytest

from app import create_app
from games.cut_in_half.shapes import (
    DIFFICULTIES, MARGIN, TARGET_AREA, area, centroid, daily_puzzle,
    generate_shape, is_convex, is_simple, reflex_count,
)

DAYS = [date(2026, 12, 7) + timedelta(days=i) for i in range(120)]


def test_same_date_same_shapes():
    d = date(2027, 3, 14)
    assert daily_puzzle(d) == daily_puzzle(d)


def test_different_dates_different_shapes():
    a, b = daily_puzzle(date(2027, 3, 14)), daily_puzzle(date(2027, 3, 15))
    assert a["shapes"] != b["shapes"]
    assert b["puzzle"] == a["puzzle"] + 1


def test_puzzle_numbering_starts_at_one():
    assert daily_puzzle(date(2026, 12, 7))["puzzle"] == 1


@pytest.mark.parametrize("day", DAYS)
def test_daily_shapes_are_valid(day):
    puzzle = daily_puzzle(day)
    assert [s["difficulty"] for s in puzzle["shapes"]] == list(DIFFICULTIES)
    for shape in puzzle["shapes"]:
        pts = [tuple(p) for p in shape["points"]]
        assert is_simple(pts), f"self-intersecting {shape['difficulty']} on {day}"
        assert all(MARGIN <= v <= 1 - MARGIN for p in pts for v in p)
        assert area(pts) == pytest.approx(TARGET_AREA, rel=0.01)
        cx, cy = centroid(pts)
        assert cx == pytest.approx(0.5, abs=1e-3) and cy == pytest.approx(0.5, abs=1e-3)


@pytest.mark.parametrize("day", DAYS[:30])
def test_difficulty_progression(day):
    convex, concave, irregular = ([tuple(p) for p in s["points"]] for s in daily_puzzle(day)["shapes"])
    assert is_convex(convex)
    assert reflex_count(concave) >= 1
    assert reflex_count(irregular) >= 3
    assert len(convex) < len(concave) < len(irregular)


def test_practice_shapes_are_simple():
    rng = random.Random(1234)
    for _ in range(100):
        for d in DIFFICULTIES:
            assert is_simple([tuple(p) for p in generate_shape(rng, d)])


def test_is_simple_detects_self_intersections():
    bowtie = [(0, 0), (1, 1), (1, 0), (0, 1)]
    touching = [(0, 0), (2, 0), (2, 2), (1, 0), (0, 2)]  # vertex touches an edge
    fold = [(0, 0), (2, 0), (1, 0), (1, 1)]  # edge doubles back on itself
    square = [(0, 0), (1, 0), (1, 1), (0, 1)]
    assert not is_simple(bowtie)
    assert not is_simple(touching)
    assert not is_simple(fold)
    assert is_simple(square)


def test_api_today():
    client = create_app().test_client()
    res = client.get("/cut-in-half/api/puzzle/today")
    assert res.status_code == 200
    data = res.get_json()
    assert set(data) >= {"puzzle", "date", "shapes"}
    assert len(data["shapes"]) == 3
    assert all(0 <= v <= 1 for s in data["shapes"] for p in s["points"] for v in p)
    assert res.headers["Cache-Control"] == "no-store"


def test_pages_render():
    client = create_app().test_client()
    assert client.get("/").status_code == 200
    page = client.get("/cut-in-half/")
    assert page.status_code == 200 and b"Cut It in Half" in page.data
    assert client.get("/cut-in-half/static/geometry.js").status_code == 200
    assert client.get("/shared/static/js/streak.js").status_code == 200
    assert client.get("/cut-in-half/api/practice?difficulty=concave").get_json()["difficulty"] == "concave"
