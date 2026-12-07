from datetime import date, timedelta

import pytest

from app import create_app
from games.hidden_word import multiplayer as mp
from games.hidden_word import words as w
from shared.daily import utc_today

API = "/hidden-word/api"


@pytest.fixture()
def client():
    return create_app().test_client()


def wrong_for(answer, avoid=""):
    return next(x for x in w.ANSWERS if x != answer and not set(x) & set(answer + avoid))


# ---- scoring rules

def test_score_colours():
    s = w.score
    assert s("crane", "crane") == ["correct"] * 5
    assert s("aabbb", "xaaxx") == ["present", "correct", "absent", "absent", "absent"]  # 2 a's each
    assert s("speed", "abide") == ["absent", "absent", "present", "absent", "present"]  # one e coloured
    assert s("eerie", "there") == ["present", "absent", "present", "absent", "correct"]  # greens first
    assert s("lilly", "alley") == ["present", "absent", "correct", "absent", "correct"]


def test_word_lists():
    assert len(w.ANSWERS) > 2000 and len(w.VALID) > 12000
    assert all(len(x) == w.LENGTH and x.isalpha() and x.islower() for x in w.ANSWERS)
    assert w.check_word("abc") == "Not enough letters"
    assert w.check_word("xxxxx") == "Not in word list"
    assert w.check_word(w.ANSWERS[0]) is None


# ---- daily word

def test_daily_word_is_stable_and_changes_daily():
    assert w.daily_answer(5) == w.daily_answer(5)
    first_pass = {w.daily_index(n) for n in range(1, len(w.ANSWERS) + 1)}
    assert len(first_pass) == len(w.ANSWERS)  # no repeats until the list runs out


def test_points():
    assert w.POINTS == sorted(w.POINTS, reverse=True) and w.POINTS[0] == 100 and len(w.POINTS) == w.TURNS


def test_daily_api(client):
    data = client.get(f"{API}/puzzle/today").get_json()
    today = w.today_number(utc_today())
    assert data["puzzle"] == today and data["turns"] == w.TURNS
    assert "answer" not in data and w.daily_answer(today) not in str(data)

    answer = w.daily_answer(today)
    miss = wrong_for(answer)
    guess = lambda word, turn, n=today: client.post(f"{API}/guess", json={"puzzle": n, "guess": word, "turn": turn})
    assert guess(miss, 1).get_json() == {"result": ["absent"] * 5, "solved": False}
    assert guess("xxxxx", 2).status_code == 422
    assert "answer" not in guess(miss, 5).get_json()          # not revealed early
    assert guess(miss, 6).get_json()["answer"] == answer      # out of rows: reveal
    assert guess(answer.upper(), 3).get_json()["solved"] is True
    # Yesterday's word can still be finished after midnight; tomorrow's is locked.
    assert guess(miss, 1, today - 1).status_code in (200, 400)
    assert guess(miss, 1, today + 1).status_code == 400
    assert guess(miss, 1, "1").status_code == 400


def test_epoch_is_puzzle_one():
    assert w.today_number(w.EPOCH) == 1
    assert w.today_number(w.EPOCH + timedelta(days=9)) == 10


# ---- practice

def test_practice_tokens(client):
    token = client.post(f"{API}/practice/new").get_json()["token"]
    answer = w.practice_answer(token)
    assert answer in w.ANSWERS and answer not in token
    assert answer != w.daily_answer(w.today_number(utc_today()))
    miss = wrong_for(answer)
    play = lambda word, turn, t=token: client.post(f"{API}/practice/guess", json={"token": t, "guess": word, "turn": turn})
    assert play(miss, 1).get_json() == {"result": ["absent"] * 5, "solved": False}
    assert play(miss, 6).get_json()["answer"] == answer
    assert play(answer, 2).get_json()["solved"] is True
    assert play(miss, 1, token[:-2] + "xx").status_code == 400  # tampered
    assert client.post(f"{API}/practice/giveup", json={"token": token}).get_json() == {"answer": answer}
    assert client.post(f"{API}/practice/giveup", json={"token": "nope"}).status_code == 400


def test_page_and_hub(client):
    page = client.get("/hidden-word/")
    assert page.status_code == 200 and b"game.js" in page.data
    assert b'href="/hidden-word/"' in client.get("/").data


# ---- versus: the original multiplayer rules, with a fake clock

def test_versus_session(tmp_path, monkeypatch, client):
    monkeypatch.setitem(mp.DB, "path", tmp_path / "mp.db")
    monkeypatch.setitem(mp.DB, "ready", False)
    clock = [1_000_000.0]
    monkeypatch.setattr(mp.time, "time", lambda: clock[0])
    online = []  # players whose page is open: they check in every few seconds

    def tick(s):
        while s > 0:
            step = min(5, s)
            clock[0] += step
            s -= step
            for code, tok in online:
                client.get(f"{API}/mp/{code}?token={tok}")

    post = lambda url, **body: client.post(f"{API}/mp" + url, json=body)
    state = lambda code, tok: client.get(f"{API}/mp/{code}?token={tok}").get_json()

    def answer(code):
        with mp.Tx() as db:
            room = db.execute("SELECT * FROM rooms WHERE code = ?", (code,)).fetchone()
            return w.ANSWERS[mp._round(db, code, room["round"])["answer"]]

    # create / join
    assert post("/create", name="  ").status_code == 400
    r = post("/create", name="Asha", rounds=2).get_json()
    code, A = r["code"], r["token"]
    assert len(code) == 4 and set(code) <= set(mp.CODE_CHARS)
    B = post("/join", code=code.lower(), name="Ben").get_json()["token"]
    online += [(code, A), (code, B)]
    C = post("/join", code=code, name="asha").get_json()["token"]
    assert [p["name"] for p in state(code, A)["players"]] == ["Asha", "Ben", "asha 2"]
    assert post("/join", code="ZZZZ", name="X").status_code == 404

    # ready check: everyone connected must be ready
    post(f"/{code}/ready", token=A)
    post(f"/{code}/ready", token=B)
    assert state(code, A)["state"] == "lobby"
    post(f"/{code}/leave", token=C)
    s = state(code, A)
    assert s["state"] == "round" and s["round"] == 1 and len(s["players"]) == 2
    assert post("/join", code=code, name="Late").status_code == 409
    assert post(f"/{code}/guess", token=A, guess="crane").get_json()["error"] == "Wait for the countdown"
    tick(mp.COUNTDOWN)

    # A solves on row 6 fast, B on row 4 slower: B wins on total time
    ans = answer(code)
    x = wrong_for(ans)
    assert post(f"/{code}/guess", token=A, guess="xxxxx").status_code == 422
    assert "answer" not in state(code, A) and "results" not in state(code, A)
    for _ in range(5):
        post(f"/{code}/guess", token=A, guess=x)
        tick(2)
    tick(30)
    r = post(f"/{code}/guess", token=A, guess=ans).get_json()
    assert r["solved"] and r["row"] == 6
    s = state(code, B)
    assert s["round_info"]["first_solver"] == "Asha"
    assert abs(s["round_info"]["deadline"] - (clock[0] + mp.AFTER_FIRST_SOLVE)) < 1e-6
    assert post(f"/{code}/guess", token=A, guess=x).status_code == 409
    for _ in range(3):
        post(f"/{code}/guess", token=B, guess=x)
        tick(5)
    tick(60)
    post(f"/{code}/guess", token=B, guess=ans)
    s = state(code, A)
    assert s["state"] == "round_over" and s["answer"] == ans
    res = {r["name"]: r for r in s["results"]}
    assert res["Ben"]["place"] == 1 and res["Asha"]["place"] == 2
    assert res["Ben"]["total"] == res["Ben"]["tries"] * 60 + res["Ben"]["time"]
    assert (res["Ben"]["round_points"], res["Asha"]["round_points"]) == (10, 7)

    # word 2: B never solves and is cut off 2 minutes after A
    post(f"/{code}/ready", token=A)
    post(f"/{code}/ready", token=B)
    assert state(code, A)["round"] == 2
    tick(mp.COUNTDOWN)
    ans = answer(code)
    tick(50)
    post(f"/{code}/guess", token=A, guess=ans)
    near = next(v for v in w.ANSWERS if v != ans and sum(a == b for a, b in zip(v, ans)) >= 3)
    post(f"/{code}/guess", token=B, guess=near)
    tick(mp.AFTER_FIRST_SOLVE + 1)
    assert post(f"/{code}/guess", token=B, guess=wrong_for(ans)).status_code == 409
    s = state(code, B)
    assert s["state"] == "finished"
    res = {r["name"]: r for r in s["results"]}
    assert res["Asha"]["place"] == 1 and not res["Ben"]["solved"]
    assert res["Ben"]["points"] == res["Ben"]["greens"] * 10 + res["Ben"]["oranges"] * 5 >= 30
    table = {t["name"]: t for t in s["standings"]}
    assert table["Asha"]["points"] == table["Ben"]["points"] == 17
    assert table["Asha"]["place"] == table["Ben"]["place"] == 1

    # full room
    r = post("/create", name="H", rounds=1).get_json()
    for i in range(mp.MAX_PLAYERS - 1):
        assert post("/join", code=r["code"], name=f"p{i}").status_code == 200
    assert post("/join", code=r["code"], name="one too many").status_code == 409
    assert client.get(f"{API}/mp/{r['code']}?token=bad").status_code == 404
