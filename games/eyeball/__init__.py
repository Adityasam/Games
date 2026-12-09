from flask import Blueprint, jsonify, render_template

from shared.daily import utc_today

from .puzzle import client_config, daily_puzzle, practice_round

bp = Blueprint(
    "eyeball",
    __name__,
    url_prefix="/eyeball",
    template_folder="templates",
    static_folder="static",
    static_url_path="/static",
)


def _no_store(resp):
    resp.headers["Cache-Control"] = "no-store"
    return resp


@bp.get("/")
def index():
    return render_template("eyeball/index.html")


@bp.get("/api/puzzle/today")
def puzzle_today():
    return _no_store(jsonify({**daily_puzzle(utc_today()), "config": client_config()}))


@bp.get("/api/practice")
def practice():
    return _no_store(jsonify(practice_round()))
