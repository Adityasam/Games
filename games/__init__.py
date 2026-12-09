"""Registry of daily games. Add a blueprint and an entry here per game."""
from .cut_in_half import bp as cut_in_half_bp
from .cut_in_half.shapes import EPOCH as CUT_EPOCH, GAME_ID as CUT_ID
from .odd_one import bp as odd_one_bp
from .odd_one.puzzle import EPOCH as ODD_EPOCH, GAME_ID as ODD_ID, ROUNDS as ODD_ROUNDS
from .eyeball import bp as eyeball_bp
from .eyeball.puzzle import EPOCH as EYE_EPOCH, GAME_ID as EYE_ID, ROUNDS as EYE_ROUNDS
from .hidden_word import bp as hidden_word_bp
from .hidden_word.words import EPOCH as WORD_EPOCH, GAME_ID as WORD_ID
from .shadow_match import bp as shadow_match_bp
from .shadow_match.config import DIFFICULTIES as SHADOW_ROUNDS, EPOCH as SHADOW_EPOCH, GAME_ID as SHADOW_ID

BLUEPRINTS = [cut_in_half_bp, odd_one_bp, shadow_match_bp, hidden_word_bp, eyeball_bp]

# id must match the GAME_ID each game uses for its localStorage keys.
GAMES = [
    {
        "id": CUT_ID,
        "name": "Cut It in Half",
        "endpoint": "cut_in_half.index",
        "icon": "cut",
        "colors": ("#e83e8c", "#ff7a59"),
        "blurb": "One line. Two equal halves.",
        "epoch": CUT_EPOCH,
        "rounds": 3,
        "max": 100,
    },
    {
        "id": ODD_ID,
        "name": "Odd One",
        "endpoint": "odd_one.index",
        "icon": "odd",
        "colors": ("#7b5cff", "#c45cff"),
        "blurb": "Spot the tile that's not quite right.",
        "epoch": ODD_EPOCH,
        "rounds": ODD_ROUNDS,
        "max": 100,
    },
    {
        "id": SHADOW_ID,
        "name": "Shadow Match",
        "endpoint": "shadow_match.index",
        "icon": "shadow",
        "colors": ("#3b6dff", "#1fb6e8"),
        "blurb": "Turn the blocks until the shadow fits.",
        "epoch": SHADOW_EPOCH,
        "rounds": len(SHADOW_ROUNDS),
        "max": 100,
    },
    {
        "id": WORD_ID,
        "name": "Hidden Word",
        "endpoint": "hidden_word.index",
        "icon": "word",
        "colors": ("#0e9f78", "#4cbf45"),
        "blurb": "Find the five-letter word in six tries.",
        "epoch": WORD_EPOCH,
        "rounds": 1,
        "max": 100,
    },
    {
        "id": EYE_ID,
        "name": "Eyeball",
        "endpoint": "eyeball.index",
        "icon": "angle",
        "colors": ("#f0650f", "#f5a00b"),
        "blurb": "Set the angle by eye. No protractor.",
        "epoch": EYE_EPOCH,
        "rounds": EYE_ROUNDS,
        "max": 100,
    },
]
