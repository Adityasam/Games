import random
from datetime import date, timedelta

from app import create_app
from games.eyeball.puzzle import CONFIG, EPOCH, ROUNDS, daily_puzzle, practice_round

DAYS = [EPOCH + timedelta(days=i) for i in range(400)]


def in_band(t, band):
    return band[0] <= t <= band[1]


def test_same_date_same_angles():
    d = date(2027, 3, 1)
    assert daily_puzzle(d) == daily_puzzle(d)
    assert daily_puzzle(d)["rounds"] != daily_puzzle(d + timedelta(days=1))["rounds"]


def test_epoch_is_puzzle_one():
    assert daily_puzzle(EPOCH)["puzzle"] == 1


def test_daily_rounds_follow_the_rules():
    near, within = CONFIG["avoid"]["near"], CONFIG["avoid"]["within"]
    s = CONFIG["start"]
    for d in DAYS:
        rounds = daily_puzzle(d)["rounds"]
        assert len(rounds) == ROUNDS
        targets = [r["target"] for r in rounds]
        # One angle from each band, so every day mixes sharp, wide and in-between.
        assert sorted(sum(in_band(t, b) for t in targets) >= 1 for b in CONFIG["bands"]) == [True] * len(CONFIG["bands"])
        for t in targets:
            assert all(abs(t - n) > within for n in near), (d, t)
        for i, a in enumerate(targets):
            for b in targets[:i]:
                assert abs(a - b) >= CONFIG["min_gap"]
        for r in rounds:
            assert s["min"] <= r["start"] <= s["max"]
            assert abs(r["start"] - r["target"]) >= s["min_offset"]


def test_practice_rounds():
    rng = random.Random(3)
    for _ in range(500):
        r = practice_round(rng)
        assert any(in_band(r["target"], b) for b in CONFIG["bands"])
        assert abs(r["start"] - r["target"]) >= CONFIG["start"]["min_offset"]


def test_api_and_hub():
    c = create_app().test_client()
    res = c.get("/eyeball/api/puzzle/today")
    data = res.get_json()
    assert res.headers["Cache-Control"] == "no-store"
    assert len(data["rounds"]) == ROUNDS and data["config"]["scoring"] == CONFIG["scoring"]
    assert set(c.get("/eyeball/api/practice").get_json()) == {"target", "start"}
    assert c.get("/eyeball/").status_code == 200
    assert b'href="/eyeball/"' in c.get("/").data
