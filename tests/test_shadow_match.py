import json
import random
from datetime import date, timedelta

import pytest

from app import create_app
from games.shadow_match import pool as pool_mod
from games.shadow_match.config import CONFIG, DIFFICULTIES, EPOCH, REJECTION
from games.shadow_match.generate import box_size, canonical, is_connected, variation
from games.shadow_match.projection import overlap, shadow_mask
from shared.daily import pool_pick

POOL = pool_mod.load_pool()["puzzles"]
ALL = [p for d in DIFFICULTIES for p in POOL[d]]


@pytest.fixture(autouse=True)
def no_exclusions(monkeypatch):
    # Tests run against the full pool regardless of what the preview page marked.
    monkeypatch.setattr(pool_mod, "load_excluded", lambda: set())


def test_same_date_same_puzzles():
    d = date(2027, 2, 3)
    assert pool_mod.daily_puzzle(d) == pool_mod.daily_puzzle(d)
    assert pool_mod.daily_puzzle(d) != pool_mod.daily_puzzle(d + timedelta(days=1))


def test_rounds_are_easy_medium_hard():
    rounds = pool_mod.daily_puzzle(EPOCH)["rounds"]
    assert [r["difficulty"] for r in rounds] == list(DIFFICULTIES)


@pytest.mark.parametrize("difficulty", DIFFICULTIES)
def test_no_repeats_until_pool_runs_out(difficulty):
    n = len(POOL[difficulty])
    first_pass = [pool_mod.rounds_for(k)[DIFFICULTIES.index(difficulty)]["id"] for k in range(1, n + 1)]
    assert len(set(first_pass)) == n
    # Second pass starts again with a different order, still covering everything.
    second = {POOL[difficulty][pool_pick("shadow-match", difficulty, k, n)]["id"] for k in range(n + 1, 2 * n + 1)}
    assert len(second) == n


def test_pool_size():
    for d in DIFFICULTIES:
        assert len(POOL[d]) >= CONFIG["pool"]["min_per_difficulty"]
    assert len({p["id"] for p in ALL}) == len(ALL)


@pytest.mark.parametrize("difficulty", DIFFICULTIES)
def test_objects_are_connected_and_sized(difficulty):
    lo, hi = CONFIG["difficulties"][difficulty]["cubes"]
    for p in POOL[difficulty]:
        assert is_connected(p["cubes"]), p["id"]
        assert lo <= len(p["cubes"]) <= hi, p["id"]
        assert box_size(p["cubes"]) <= CONFIG["box"], p["id"]


def test_is_connected_rejects_gaps():
    assert not is_connected([[0, 0, 0], [2, 0, 0]])
    assert not is_connected([[0, 0, 0], [1, 1, 0]])  # edge contact only
    assert is_connected([[0, 0, 0], [1, 0, 0], [1, 1, 0]])


@pytest.mark.parametrize("difficulty", DIFFICULTIES)
def test_starts_are_not_already_solved(difficulty):
    limit = REJECTION["start_overlap_max"]
    for p in POOL[difficulty]:
        assert overlap(shadow_mask(p["cubes"], *p["target"]), shadow_mask(p["cubes"], *p["start"])) <= limit, p["id"]


def test_shadows_change_with_rotation():
    cache = {}
    for p in ALL:
        key = tuple(map(tuple, p["cubes"]))
        if key not in cache:
            cache[key] = variation(p["cubes"])
        assert cache[key] <= REJECTION["variation_max_mean_overlap"], p["id"]
    # A 2x2x2 block looks much the same from everywhere: the rule must catch it.
    block = [[x, y, z] for x in (0, 1) for y in (0, 1) for z in (0, 1)]
    assert variation(block) > REJECTION["variation_max_mean_overlap"]


@pytest.mark.parametrize("difficulty", DIFFICULTIES)
def test_no_near_duplicates(difficulty):
    puzzles = POOL[difficulty]
    masks = [shadow_mask(p["cubes"], *p["target"]) for p in puzzles]
    limit = REJECTION["near_duplicate_overlap"]
    for i in range(len(masks)):
        for j in range(i):
            assert overlap(masks[i], masks[j]) <= limit, (puzzles[i]["id"], puzzles[j]["id"])
    uses = {}
    for p in puzzles:
        key = canonical(p["cubes"])
        uses[key] = uses.get(key, 0) + 1
    assert max(uses.values()) <= CONFIG["pool"]["max_puzzles_per_shape"]


def test_canonical_ignores_rotation():
    shape = [[0, 0, 0], [1, 0, 0], [2, 0, 0], [2, 1, 0], [2, 1, 1]]
    turned = [[-y, x, z] for x, y, z in shape]
    assert canonical(shape) == canonical(turned)


def test_practice_avoids_today_and_next_30_days(monkeypatch):
    today = EPOCH + timedelta(days=10)
    reserved = pool_mod.reserved_ids(today)
    assert len(reserved) >= 3 * 31 - 5  # (a few days can share an id only across passes)
    rng = random.Random(7)
    for _ in range(300):
        r = pool_mod.practice_round(today, rng=rng)["round"]
        assert r["id"] not in reserved


def test_excluded_puzzles_are_skipped(monkeypatch):
    first = pool_mod.daily_puzzle(EPOCH)["rounds"][0]["id"]
    monkeypatch.setattr(pool_mod, "load_excluded", lambda: {first})
    for k in range(1, 400):
        assert pool_mod.rounds_for(k)[0]["id"] != first


def test_api_and_pages():
    app = create_app()
    client = app.test_client()
    res = client.get("/shadow-match/api/puzzle/today")
    data = res.get_json()
    assert res.headers["Cache-Control"] == "no-store"
    assert {"puzzle", "date", "rounds", "config"} <= set(data)
    assert set(data["rounds"][0]) == {"id", "difficulty", "cubes", "target", "start"}
    assert data["config"]["raster"] == CONFIG["raster"]
    assert data["config"]["timing"] == CONFIG["timing"]
    assert client.get("/shadow-match/api/practice").status_code == 200
    page = client.get("/shadow-match/")
    assert page.status_code == 200 and b"three.min.js" not in client.get("/odd-one/").data
    assert b'href="/shadow-match/"' in client.get("/").data
    # Dev preview exists only in debug mode.
    assert client.get("/shadow-match/dev/preview").status_code == 404
    assert client.post("/shadow-match/dev/api/exclude", json={"id": "easy-001", "excluded": True}).status_code == 404
    app.debug = True
    assert client.get("/shadow-match/dev/preview").status_code == 200
    assert len(client.get("/shadow-match/dev/api/pool").get_json()["puzzles"]["easy"]) == len(POOL["easy"])


def test_pool_json_is_valid():
    raw = pool_mod.POOL_FILE.read_text(encoding="utf-8")
    assert json.loads(raw)["raster"] == CONFIG["raster"]


def test_timing_config_is_sane():
    t = CONFIG["timing"]
    assert 0 < t["min_factor"] <= 1
    for d in DIFFICULTIES:
        assert 0 <= t[d]["grace"] < t[d]["limit"]
    # Harder rounds get at least as much time.
    assert [t[d]["grace"] for d in DIFFICULTIES] == sorted(t[d]["grace"] for d in DIFFICULTIES)
    assert [t[d]["limit"] for d in DIFFICULTIES] == sorted(t[d]["limit"] for d in DIFFICULTIES)
