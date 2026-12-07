import random

from flask import Blueprint, jsonify, render_template, request

from shared.daily import utc_today

from .shapes import DIFFICULTIES, daily_puzzle, generate_shape

bp = Blueprint(
    "cut_in_half",
    __name__,
    url_prefix="/cut-in-half",
    template_folder="templates",
    static_folder="static",
    static_url_path="/static",
)


def _no_store(resp):
    resp.headers["Cache-Control"] = "no-store"
    return resp


@bp.get("/")
def index():
    return render_template("cut_in_half/index.html")


@bp.get("/api/puzzle/today")
def puzzle_today():
    return _no_store(jsonify(daily_puzzle(utc_today())))


@bp.get("/api/practice")
def practice():
    difficulty = request.args.get("difficulty")
    if difficulty not in DIFFICULTIES:
        difficulty = random.choice(DIFFICULTIES)
    shape = generate_shape(random.Random(), difficulty)
    return _no_store(jsonify({"difficulty": difficulty, "points": shape}))
