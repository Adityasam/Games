from flask import Blueprint, jsonify, render_template, request

from shared.daily import utc_today

from .config import TYPES
from .puzzle import daily_puzzle, practice_puzzle
from .seal import seal_puzzle

bp = Blueprint(
    "odd_one",
    __name__,
    url_prefix="/odd-one",
    template_folder="templates",
    static_folder="static",
    static_url_path="/static",
)


def _no_store(resp):
    resp.headers["Cache-Control"] = "no-store"
    return resp


@bp.get("/")
def index():
    return render_template("odd_one/index.html", types=TYPES)


@bp.get("/api/puzzle/today")
def puzzle_today():
    return _no_store(jsonify(seal_puzzle(daily_puzzle(utc_today()))))


@bp.get("/api/practice")
def practice():
    return _no_store(jsonify(seal_puzzle(practice_puzzle(request.args.get("type")))))
