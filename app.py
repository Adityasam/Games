from flask import Flask, render_template

from games import BLUEPRINTS, GAMES
from shared.blueprint import bp as shared_bp
from shared.daily import puzzle_number, utc_today


def create_app() -> Flask:
    app = Flask(__name__, static_folder=None)
    app.register_blueprint(shared_bp)
    for bp in BLUEPRINTS:
        app.register_blueprint(bp)

    @app.get("/")
    def hub():
        today = utc_today()
        games = [{**g, "puzzle": puzzle_number(today, g["epoch"])} for g in GAMES]
        return render_template("hub.html", games=games)

    return app


app = create_app()

if __name__ == "__main__":
    app.run(debug=True)
