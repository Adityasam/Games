"""Serves the shared base template and the shared JS/CSS used by every game."""
from flask import Blueprint

bp = Blueprint(
    "shared",
    __name__,
    template_folder="templates",
    static_folder="static",
    static_url_path="/shared/static",
)
