import json
import random
from datetime import date, timedelta

import pytest

from app import create_app
from games.odd_one import config
from games.odd_one.puzzle import (
    daily_puzzle, in_srgb_gamut, oklch_to_rgb8, practice_puzzle, type_for,
)

DAYS = [date(2026, 12, 7) + timedelta(days=i) for i in range(120)]
DIFF_KEY = {"shade": None, "rotation": "rotation", "size": "size", "corners": "radius"}


def all_puzzles():
    yield from (daily_puzzle(d) for d in DAYS)
    rng = random.Random(99)
    for _ in range(50):
        for kind in config.TYPES:
            yield practice_puzzle(kind, rng)


def test_same_date_same_puzzle():
    d = date(2027, 5, 1)
    assert daily_puzzle(d) == daily_puzzle(d)


def test_seed_is_per_game():
    # Same date, different game id => different sequence from Cut It in Half's.
    from games.cut_in_half.shapes import daily_puzzle as cut_puzzle
    import shared.daily as daily
    d = date(2027, 5, 1)
    assert daily.daily_rng("odd-one", d).random() != daily.daily_rng("cut-in-half", d).random()
    assert daily_puzzle(d) != cut_puzzle(d)


def test_types_rotate_by_date():
    kinds = [daily_puzzle(d)["type"] for d in DAYS[:8]]
    assert kinds == list(config.TYPES) * 2
    assert type_for(1) == "shade"


def test_payload_shape():
    p = daily_puzzle(DAYS[0])
    assert {"puzzle", "date", "type", "rounds"} <= set(p)
    assert [r["grid"] for r in p["rounds"]] == list(config.GRID_SIZES)
    for r in p["rounds"]:
        assert {"grid", "odd_index", "base", "odd", "difference"} <= set(r)


@pytest.mark.parametrize("puzzle", list(all_puzzles()), ids=lambda p: p["type"])
def test_exactly_one_valid_odd_tile(puzzle):
    for r in puzzle["rounds"]:
        assert isinstance(r["odd_index"], int)
        assert 0 <= r["odd_index"] < r["grid"] ** 2
        # Base and odd styles differ in exactly the one property for this type.
        changed = {k for k in r["base"] if r["base"][k] != r["odd"][k]}
        assert changed == {"color" if puzzle["type"] == "shade" else DIFF_KEY[puzzle["type"]]}


@pytest.mark.parametrize("day", DAYS[:12])
def test_difficulty_increases_each_round(day):
    p = daily_puzzle(day)
    amounts = [abs(r["difference"]) for r in p["rounds"]]
    assert amounts == sorted(amounts, reverse=True)
    assert len(set(amounts)) == len(amounts)
    grids = [r["grid"] for r in p["rounds"]]
    assert grids == sorted(grids) and len(set(grids)) == len(grids)


def test_config_amounts_shrink():
    for kind, amounts in config.AMOUNTS.items():
        assert len(amounts) == len(config.GRID_SIZES), kind
        assert all(a > b > 0 for a, b in zip(amounts, amounts[1:])), kind


def test_shades_distinguishable_and_in_gamut():
    checked = 0
    for p in all_puzzles():
        if p["type"] != "shade":
            continue
        for r in p["rounds"]:
            (bl, bc, bh), (ol, oc, oh) = r["base"]["color"]["oklch"], r["odd"]["color"]["oklch"]
            assert (bc, bh) == (oc, oh)  # lightness only
            assert ol != bl
            assert in_srgb_gamut(bl, bc, bh) and in_srgb_gamut(ol, oc, oh)
            assert r["base"]["color"]["hex"] != r["odd"]["color"]["hex"]
            assert oklch_to_rgb8(bl, bc, bh) != oklch_to_rgb8(ol, oc, oh)
            checked += 1
    assert checked > 100


def test_corners_and_size_stay_drawable():
    for p in all_puzzles():
        for r in p["rounds"]:
            for style in (r["base"], r["odd"]):
                assert 0 <= style["radius"] <= 0.5
                assert 0 < style["size"] < 1


def test_api_and_pages():
    client = create_app().test_client()
    res = client.get("/odd-one/api/puzzle/today")
    assert res.status_code == 200 and res.headers["Cache-Control"] == "no-store"
    assert len(res.get_json()["rounds"]) == 5
    assert client.get("/odd-one/api/practice?type=corners").get_json()["type"] == "corners"
    assert client.get("/odd-one/").status_code == 200
    hub = client.get("/").data
    assert b'href="/cut-in-half/"' in hub and b'href="/odd-one/"' in hub


# ---- sealed rounds: the answer is not readable in the API response

from games.odd_one.seal import open_blob, seal_blob, seal_puzzle  # noqa: E402

# Shared with tests/js/odd_one_seal.test.mjs: both languages must produce/open this exactly.
SEAL_VECTOR = ({"i": 7, "b": {"x": 1}, "o": {"x": 2}}, 3735928559, 2, "g15NucsnaFYEs14kKPxUAWyBTyRYlJ48MS4KnMgiDg==")


def test_seal_vector_and_round_trip():
    secret, key, index, blob = SEAL_VECTOR
    assert seal_blob(secret, key, index) == blob
    assert open_blob(blob, key, index) == secret
    p = daily_puzzle(date(2027, 1, 5))
    sealed = seal_puzzle(p)
    for i, (r, s) in enumerate(zip(p["rounds"], sealed["rounds"])):
        assert set(s) == {"grid", "blob"} and s["grid"] == r["grid"]
        assert open_blob(s["blob"], sealed["k"], i) == {"i": r["odd_index"], "b": r["base"], "o": r["odd"]}


def test_api_hides_the_answer():
    client = create_app().test_client()
    for url in ("/odd-one/api/puzzle/today", "/odd-one/api/practice?type=shade"):
        data = client.get(url).get_json()
        text = json.dumps(data)
        for key in ("odd_index", "base", "odd", "hex", "oklch", "radius", "rotation", "size"):
            assert f'"{key}":' not in text, (url, key)
        assert "#" not in text  # no colour codes
        assert {"k", "rounds", "type"} <= set(data)
    # A fresh key per response: the same day never looks the same twice.
    a, b = (client.get("/odd-one/api/puzzle/today").get_json() for _ in range(2))
    assert a["rounds"][0]["blob"] != b["rounds"][0]["blob"]
