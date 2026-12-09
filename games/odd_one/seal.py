"""Hide each round's answer from casual inspection of the API response.

The browser must know which tile to draw differently, so this is obfuscation, not secrecy:
the odd index and both tile styles travel as one XOR-scrambled blob per round, keyed by a
random number sent with the response. static/seal.js mirrors this exactly.
"""
from __future__ import annotations

import base64
import json
import secrets

MASK = 0xFFFFFFFF


def _imul(a: int, b: int) -> int:
    return (a * b) & MASK


def keystream(seed: int):
    """mulberry32: the same 32-bit sequence as the JS version."""
    a = seed & MASK
    while True:
        a = (a + 0x6D2B79F5) & MASK
        t = _imul(a ^ (a >> 15), a | 1)
        t = ((t + _imul(t ^ (t >> 7), t | 61)) & MASK) ^ t
        yield (t ^ (t >> 14)) & MASK


def _round_seed(key: int, index: int) -> int:
    return (key ^ _imul(index + 1, 0x9E3779B1)) & MASK


def _xor(data: bytes, seed: int) -> bytes:
    out = bytearray()
    stream = keystream(seed)
    while len(out) < len(data):
        out += next(stream).to_bytes(4, "little")
    return bytes(b ^ k for b, k in zip(data, out))


def seal_blob(secret: dict, key: int, index: int) -> str:
    raw = json.dumps(secret, separators=(",", ":")).encode("utf-8")
    return base64.b64encode(_xor(raw, _round_seed(key, index))).decode("ascii")


def open_blob(blob: str, key: int, index: int) -> dict:
    return json.loads(_xor(base64.b64decode(blob), _round_seed(key, index)).decode("utf-8"))


def seal_puzzle(puzzle: dict, key: int | None = None) -> dict:
    """Same puzzle with odd_index, base and odd replaced by a sealed blob per round."""
    key = secrets.randbits(32) if key is None else key
    rounds = []
    for i, r in enumerate(puzzle["rounds"]):
        secret = {"i": r["odd_index"], "b": r["base"], "o": r["odd"]}
        rounds.append({"grid": r["grid"], "blob": seal_blob(secret, key, i)})
    return {**puzzle, "k": key, "rounds": rounds}
