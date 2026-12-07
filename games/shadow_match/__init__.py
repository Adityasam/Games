from flask import Blueprint, abort, current_app, jsonify, render_template, request

from shared.daily import utc_today

from .config import DIFFICULTIES, client_config
from .pool import daily_puzzle, find, load_excluded, load_pool, practice_round, save_excluded

bp = Blueprint(
    "shadow_match",
    __name__,
    url_prefix="/shadow-match",
    template_folder="templates",
    static_folder="static",
    static_url_path="/static",
)


def _no_store(resp):
    resp.headers["Cache-Control"] = "no-store"
    return resp


@bp.get("/")
def index():
    return render_template("shadow_match/index.html", dev=current_app.debug)


@bp.get("/api/puzzle/today")
def puzzle_today():
    return _no_store(jsonify(daily_puzzle(utc_today())))


@bp.get("/api/practice")
def practice():
    # Dev only: ?id=easy-001 plays one specific pool puzzle (link from the preview page).
    puzzle_id = request.args.get("id")
    if puzzle_id and current_app.debug:
        p = find(puzzle_id) or abort(404)
        round_ = {k: p[k] for k in ("id", "difficulty", "cubes", "target", "start")}
        return _no_store(jsonify({"config": client_config(), "round": round_}))
    return _no_store(jsonify(practice_round(utc_today(), request.args.get("difficulty"))))


# ---------- dev-only puzzle preview (flask run --debug) ----------

def _dev_only():
    if not current_app.debug:
        abort(404)


@bp.get("/dev/preview")
def dev_preview():
    _dev_only()
    return render_template("shadow_match/preview.html", difficulties=DIFFICULTIES)


@bp.get("/dev/api/pool")
def dev_pool():
    _dev_only()
    return _no_store(jsonify({
        "config": client_config(),
        "puzzles": load_pool()["puzzles"],
        "excluded": sorted(load_excluded()),
    }))


@bp.post("/dev/api/exclude")
def dev_exclude():
    _dev_only()
    body = request.get_json(force=True)
    puzzle_id, excluded = body.get("id"), bool(body.get("excluded"))
    if not find(puzzle_id):
        abort(404)
    ids = load_excluded()
    (ids.add if excluded else ids.discard)(puzzle_id)
    save_excluded(ids)
    return jsonify({"id": puzzle_id, "excluded": excluded, "count": len(ids)})
