"""Word lists, tile colouring, today's word and signed practice tokens for Hidden Word.

The answer never reaches the browser while a game is running: every guess is scored here.
"""
from __future__ import annotations

import os
import secrets
from datetime import date
from pathlib import Path

from itsdangerous import BadSignature, URLSafeSerializer

from shared.daily import pool_pick, puzzle_number

GAME_ID = "hidden-word"
EPOCH = date(2026, 12, 7)
LENGTH, TURNS = 5, 6
# Daily score by the number of guesses used (index 0 = solved in 1). A miss scores 0.
POINTS = [100, 90, 80, 65, 50, 35]

HERE = Path(__file__).parent
DATA_DIR = Path(os.environ.get("HIDDEN_WORD_DATA") or HERE / "data")


def _load(name: str) -> list[str]:
    lines = (HERE / "words" / name).read_text(encoding="utf-8").split()
    return [w for w in (x.strip().lower() for x in lines) if len(w) == LENGTH and w.isalpha()]


ANSWERS = _load("answers.txt")                    # words that can be the solution
VALID = set(ANSWERS) | set(_load("allowed.txt"))  # everything accepted as a guess


def score(guess: str, answer: str) -> list[str]:
    """Exact matches first, then each leftover answer letter can mark one 'present'."""
    result = ["absent"] * LENGTH
    left = []
    for i, (g, a) in enumerate(zip(guess, answer)):
        if g == a:
            result[i] = "correct"
        else:
            left.append(a)
    for i, g in enumerate(guess):
        if result[i] != "correct" and g in left:
            result[i] = "present"
            left.remove(g)
    return result


def check_word(word: str) -> str | None:
    """Error message for a guess that can't be played, else None."""
    if len(word) != LENGTH or not word.isalpha():
        return "Not enough letters"
    if word not in VALID:
        return "Not in word list"
    return None


def daily_index(number: int) -> int:
    return pool_pick(GAME_ID, "answer", number, len(ANSWERS))


def daily_answer(number: int) -> str:
    return ANSWERS[daily_index(number)]


def today_number(day: date) -> int:
    return puzzle_number(day, EPOCH)


# ---- practice: unlimited words, each named by a signed token

def _secret() -> str:
    env = os.environ.get("HIDDEN_WORD_SECRET")
    if env:
        return env
    path = DATA_DIR / "secret_key"  # persisted so practice games survive restarts
    if not path.exists():
        DATA_DIR.mkdir(parents=True, exist_ok=True)
        path.write_text(secrets.token_hex(32), encoding="utf-8")
    return path.read_text(encoding="utf-8").strip()


_signer = URLSafeSerializer(_secret(), salt="hidden-word-practice")


def new_practice_token(exclude: str | None = None) -> str:
    # The random nonce gives two games with the same answer different tokens.
    while True:
        i = secrets.randbelow(len(ANSWERS))
        if ANSWERS[i] != exclude:
            return _signer.dumps({"a": i, "n": secrets.token_hex(4)})


def practice_answer(token) -> str | None:
    try:
        return ANSWERS[_signer.loads(token or "")["a"]]
    except (BadSignature, KeyError, IndexError, TypeError):
        return None
