"""Hidden Word: find the five-letter word in six tries.

Daily: one word per UTC day, the same for everyone. Practice: unlimited words named by signed
tokens. Versus: race friends on the same word (multiplayer.py). The answer stays on the server.
"""
from flask import Blueprint, jsonify, render_template, request

from shared.daily import utc_today

from . import multiplayer
from .words import (
    LENGTH, POINTS, TURNS, check_word, daily_answer, new_practice_token, practice_answer, score,
    today_number,
)

bp = Blueprint(
    "hidden_word",
    __name__,
    url_prefix="/hidden-word",
    template_folder="templates",
    static_folder="static",
    static_url_path="/static",
)
bp.register_blueprint(multiplayer.bp)


def _no_store(resp):
    resp.headers["Cache-Control"] = "no-store"
    return resp


def _turn(body) -> int:
    turn = body.get("turn")
    return turn if isinstance(turn, int) and not isinstance(turn, bool) else 0


def _scored(word: str, answer: str, turn: int):
    """Colours for one guess; the answer is only revealed after the last row misses."""
    error = check_word(word)
    if error:
        return jsonify(error=error), 422
    solved = word == answer
    out = {"result": score(word, answer), "solved": solved}
    if not solved and turn >= TURNS:
        out["answer"] = answer
    return jsonify(out)


@bp.get("/")
def index():
    return render_template("hidden_word/index.html", length=LENGTH, turns=TURNS)


@bp.get("/api/puzzle/today")
def puzzle_today():
    today = utc_today()
    return _no_store(jsonify(puzzle=today_number(today), date=today.isoformat(),
                             length=LENGTH, turns=TURNS, points=POINTS))


@bp.post("/api/guess")
def daily_guess():
    body = request.get_json(silent=True) or {}
    number = body.get("puzzle")
    # A game started before midnight can still be finished; future words stay locked.
    if not isinstance(number, int) or not 1 <= number <= today_number(utc_today()):
        return jsonify(error="Unknown puzzle"), 400
    word = str(body.get("guess", "")).lower()
    return _scored(word, daily_answer(number), _turn(body))


@bp.post("/api/practice/new")
def practice_new():
    # Never hand out today's daily word as a practice word.
    today = daily_answer(today_number(utc_today()))
    return jsonify(token=new_practice_token(exclude=today))


@bp.post("/api/practice/guess")
def practice_guess():
    body = request.get_json(silent=True) or {}
    answer = practice_answer(body.get("token"))
    if answer is None:
        return jsonify(error="Game expired, starting a new one"), 400
    return _scored(str(body.get("guess", "")).lower(), answer, _turn(body))


@bp.post("/api/practice/giveup")
def practice_giveup():
    answer = practice_answer((request.get_json(silent=True) or {}).get("token"))
    if answer is None:
        return jsonify(error="Unknown game"), 400
    return jsonify(answer=answer)
