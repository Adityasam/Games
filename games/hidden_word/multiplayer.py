"""Versus mode: rooms with a join code, a ready check, and several words per session.

Rules:
- Everyone gets the same word. A round starts for all players at once (3 s countdown), and only when
  every connected player has pressed Ready (at least 2 players for the first word).
- Once the first player solves the word, everyone else has 2 more minutes. The round also ends when
  every player is done (solved or out of rows), or 15 minutes after it started.
- Players who solved rank first, by total = guesses x 60 s + time taken (lower wins).
- Players who did not solve rank by their best row: green 10 points, orange (right letter, wrong spot)
  5 points; on a tie, whoever reached that row earlier ranks higher.
- Session standings add placement points per word (10, 7, 5, 3, 2, 1); ties share the higher place.

All times come from the server clock, and the answer never leaves the server until the round is over.
"""
import json
import secrets
import sqlite3
import time
from contextlib import closing
from pathlib import Path

from flask import Blueprint, jsonify, request

from .words import ANSWERS, DATA_DIR, TURNS, check_word, score

GUESS_PENALTY = 60          # seconds added per guess, for players who solved
AFTER_FIRST_SOLVE = 120     # seconds the others get once someone solves
ROUND_LIMIT = 15 * 60       # hard cap per word
COUNTDOWN = 3               # seconds between "everyone ready" and the start
GREEN, ORANGE = 10, 5       # letter points for players who did not solve
PLACE_POINTS = [10, 7, 5, 3, 2, 1]
MAX_PLAYERS = 8
MAX_ROUNDS = 10
AWAY_AFTER = 45             # a player who hasn't checked in for this long no longer blocks the game (phones pause background tabs)
ROOM_TTL = 12 * 3600        # rooms are cleaned up after 12 h without activity
CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'  # no 0/O, 1/I

bp = Blueprint('versus', __name__, url_prefix='/api/mp')
DB = {'path': DATA_DIR / 'multiplayer.db', 'ready': False}

SCHEMA = '''
CREATE TABLE IF NOT EXISTS rooms (
    code TEXT PRIMARY KEY, total_rounds INTEGER NOT NULL, round INTEGER NOT NULL DEFAULT 0,
    state TEXT NOT NULL DEFAULT 'lobby',        -- lobby | round | round_over | finished
    used TEXT NOT NULL DEFAULT '[]',            -- answer indexes already played this session
    created REAL NOT NULL, updated REAL NOT NULL);
CREATE TABLE IF NOT EXISTS players (
    id INTEGER PRIMARY KEY, room TEXT NOT NULL, name TEXT NOT NULL, token TEXT NOT NULL UNIQUE,
    ready INTEGER NOT NULL DEFAULT 0, seen REAL NOT NULL, joined REAL NOT NULL, left_game INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS rounds (
    room TEXT NOT NULL, n INTEGER NOT NULL, answer INTEGER NOT NULL,
    started REAL NOT NULL, first_solve REAL, ended REAL, PRIMARY KEY (room, n));
CREATE TABLE IF NOT EXISTS guesses (
    id INTEGER PRIMARY KEY, room TEXT NOT NULL, n INTEGER NOT NULL, player INTEGER NOT NULL,
    word TEXT NOT NULL, result TEXT NOT NULL, at REAL NOT NULL);
CREATE INDEX IF NOT EXISTS guesses_round ON guesses (room, n, player);
CREATE INDEX IF NOT EXISTS players_room ON players (room);
'''


def _connect():
    if not DB['ready']:
        DB['path'].parent.mkdir(parents=True, exist_ok=True)
        with closing(sqlite3.connect(DB['path'])) as c:
            c.executescript(SCHEMA)
        DB['ready'] = True
    c = sqlite3.connect(DB['path'], timeout=10, isolation_level=None)  # explicit BEGIN below
    c.row_factory = sqlite3.Row
    c.execute('PRAGMA journal_mode = WAL')
    return c


class Tx:
    """BEGIN IMMEDIATE ... COMMIT: one writer at a time, so state changes can't race."""
    def __enter__(self):
        self.c = _connect()
        self.c.execute('BEGIN IMMEDIATE')
        return self.c

    def __exit__(self, exc, *_):
        self.c.execute('ROLLBACK' if exc else 'COMMIT')
        self.c.close()


def _err(msg, code=400):
    return jsonify(error=msg), code


def _clean_name(raw):
    name = ' '.join(str(raw or '').split())[:20]
    return name or None


def _unique_name(c, code, name):
    taken = {r['name'].lower() for r in c.execute('SELECT name FROM players WHERE room = ? AND left_game = 0', (code,))}
    base, n = name, 2
    while name.lower() in taken:
        name = f'{base[:17]} {n}'
        n += 1
    return name


def _add_player(c, code, name, now):
    token = secrets.token_urlsafe(18)
    c.execute('INSERT INTO players (room, name, token, seen, joined) VALUES (?, ?, ?, ?, ?)',
              (code, _unique_name(c, code, name), token, now, now))
    return token


def _player(c, code, token):
    return c.execute('SELECT * FROM players WHERE room = ? AND token = ? AND left_game = 0', (code, token or '')).fetchone()


# ---------------------------------------------------------------- round logic

def _round(c, code, n):
    return c.execute('SELECT * FROM rounds WHERE room = ? AND n = ?', (code, n)).fetchone()


def _deadline(rnd):
    d = rnd['started'] + ROUND_LIMIT
    if rnd['first_solve'] is not None:
        d = min(d, rnd['first_solve'] + AFTER_FIRST_SOLVE)
    return d


def _player_guesses(c, code, n):
    out = {}
    for g in c.execute('SELECT * FROM guesses WHERE room = ? AND n = ? ORDER BY id', (code, n)):
        out.setdefault(g['player'], []).append({'word': g['word'], 'result': json.loads(g['result']), 'at': g['at']})
    return out


def _done(gs):
    return bool(gs) and (all(s == 'correct' for s in gs[-1]['result']) or len(gs) >= TURNS)


def _active(players, now):
    return [p for p in players if not p['left_game'] and p['seen'] >= now - AWAY_AFTER]


def _advance(c, room, now):
    """Move the room forward if the ready check passed or the round has ended. Returns the fresh room row."""
    code = room['code']
    players = c.execute('SELECT * FROM players WHERE room = ?', (code,)).fetchall()
    active = _active(players, now)
    if room['state'] in ('lobby', 'round_over'):
        need = 2 if room['state'] == 'lobby' else 1
        if len(active) >= need and all(p['ready'] for p in active):
            used = json.loads(room['used'])
            pool = [i for i in range(len(ANSWERS)) if i not in set(used)] or list(range(len(ANSWERS)))
            answer = secrets.choice(pool)
            n = room['round'] + 1
            c.execute('INSERT INTO rounds (room, n, answer, started) VALUES (?, ?, ?, ?)', (code, n, answer, now + COUNTDOWN))
            c.execute("UPDATE rooms SET state = 'round', round = ?, used = ?, updated = ? WHERE code = ?",
                      (n, json.dumps(used + [answer]), now, code))
            c.execute('UPDATE players SET ready = 0 WHERE room = ?', (code,))
    elif room['state'] == 'round':
        rnd = _round(c, code, room['round'])
        guesses = _player_guesses(c, code, room['round'])
        everyone_done = bool(active) and all(_done(guesses.get(p['id'], [])) for p in active)
        deadline = _deadline(rnd)
        if now >= deadline or (everyone_done and now >= rnd['started']):
            c.execute('UPDATE rounds SET ended = ? WHERE room = ? AND n = ?', (min(now, deadline), code, room['round']))
            state = 'finished' if room['round'] >= room['total_rounds'] else 'round_over'
            c.execute('UPDATE rooms SET state = ?, updated = ? WHERE code = ?', (state, now, code))
            c.execute('UPDATE players SET ready = 0 WHERE room = ?', (code,))
    return c.execute('SELECT * FROM rooms WHERE code = ?', (code,)).fetchone()


def round_results(c, code, n, players):
    """Ranking for one word, following the agreed rules."""
    rnd = _round(c, code, n)
    guesses = _player_guesses(c, code, n)
    rows = []
    for p in players:
        gs = guesses.get(p['id'], [])
        solved_at = next((i for i, g in enumerate(gs) if all(s == 'correct' for s in g['result'])), None)
        r = {'id': p['id'], 'name': p['name'], 'guesses': len(gs), 'grid': [g['result'] for g in gs],
             'solved': solved_at is not None, 'left': bool(p['left_game'])}
        if r['solved']:
            t = gs[solved_at]['at'] - rnd['started']
            r.update(tries=solved_at + 1, time=round(t, 1), total=round((solved_at + 1) * GUESS_PENALTY + t, 1))
            r['key'] = (0, r['total'])
        else:
            best, best_at, best_row = 0, None, None
            for g in gs:
                pts = sum(GREEN if s == 'correct' else ORANGE if s == 'present' else 0 for s in g['result'])
                if pts > best:
                    best, best_at, best_row = pts, g['at'], g['result']
            r.update(points=best, greens=(best_row or []).count('correct'), oranges=(best_row or []).count('present'))
            r['key'] = (1, -best, best_at - rnd['started'] if best_at else float('inf'))
        rows.append(r)
    rows.sort(key=lambda r: r['key'])
    for i, r in enumerate(rows):
        r['place'] = rows[i - 1]['place'] if i and r['key'] == rows[i - 1]['key'] else i + 1
        played = r['guesses'] > 0
        r['round_points'] = PLACE_POINTS[r['place'] - 1] if played and r['place'] <= len(PLACE_POINTS) else 0
    for r in rows:
        del r['key']
    return rows


def standings(c, room, players):
    """Totals over the finished words of this session."""
    upto = room['round'] if room['state'] in ('round_over', 'finished') else room['round'] - 1
    table = {p['id']: {'id': p['id'], 'name': p['name'], 'points': 0, 'wins': 0, 'left': bool(p['left_game'])} for p in players}
    for n in range(1, upto + 1):
        for r in round_results(c, room['code'], n, players):
            table[r['id']]['points'] += r['round_points']
            table[r['id']]['wins'] += r['place'] == 1 and r['guesses'] > 0
    out = sorted(table.values(), key=lambda t: (-t['points'], -t['wins'], t['name'].lower()))
    for i, t in enumerate(out):
        same = i and (t['points'], t['wins']) == (out[i - 1]['points'], out[i - 1]['wins'])
        t['place'] = out[i - 1]['place'] if same else i + 1
    return out


# ---------------------------------------------------------------- routes

@bp.post('/create')
def create():
    body = request.get_json(silent=True) or {}
    name = _clean_name(body.get('name'))
    if not name:
        return _err('Enter your name')
    try:
        rounds = max(1, min(MAX_ROUNDS, int(body.get('rounds', 3))))
    except (TypeError, ValueError):
        rounds = 3
    now = time.time()
    with Tx() as c:
        old = [r['code'] for r in c.execute('SELECT code FROM rooms WHERE updated < ?', (now - ROOM_TTL,))]
        for code in old:  # tidy up abandoned sessions
            for table in ('guesses', 'rounds', 'players'):
                c.execute(f'DELETE FROM {table} WHERE room = ?', (code,))
            c.execute('DELETE FROM rooms WHERE code = ?', (code,))
        while True:
            code = ''.join(secrets.choice(CODE_CHARS) for _ in range(4))
            if not c.execute('SELECT 1 FROM rooms WHERE code = ?', (code,)).fetchone():
                break
        c.execute('INSERT INTO rooms (code, total_rounds, created, updated) VALUES (?, ?, ?, ?)', (code, rounds, now, now))
        token = _add_player(c, code, name, now)
    return jsonify(code=code, token=token)


@bp.post('/join')
def join():
    body = request.get_json(silent=True) or {}
    name = _clean_name(body.get('name'))
    code = str(body.get('code', '')).strip().upper()
    if not name:
        return _err('Enter your name')
    now = time.time()
    with Tx() as c:
        room = c.execute('SELECT * FROM rooms WHERE code = ?', (code,)).fetchone()
        if not room:
            return _err('No game with that code', 404)
        if room['state'] != 'lobby':
            return _err('That game has already started', 409)
        players = c.execute('SELECT * FROM players WHERE room = ? AND left_game = 0', (code,)).fetchall()
        if len(_active(players, now)) >= MAX_PLAYERS:
            return _err(f'That game is full ({MAX_PLAYERS} players)', 409)
        token = _add_player(c, code, name, now)
        c.execute('UPDATE rooms SET updated = ? WHERE code = ?', (now, code))
    return jsonify(code=code, token=token)


@bp.get('/<code>')
def state(code):
    code, token, now = code.upper(), request.args.get('token', ''), time.time()
    with Tx() as c:
        me = _player(c, code, token)
        if not me:
            return _err('Not in this game', 404)
        c.execute('UPDATE players SET seen = ? WHERE id = ?', (now, me['id']))
        room = _advance(c, c.execute('SELECT * FROM rooms WHERE code = ?', (code,)).fetchone(), now)
        players = c.execute('SELECT * FROM players WHERE room = ? ORDER BY joined', (code,)).fetchall()
        active_ids = {p['id'] for p in _active(players, now)}
        out = {'code': code, 'state': room['state'], 'round': room['round'], 'rounds': room['total_rounds'],
               'now': now, 'me': me['id'], 'max_players': MAX_PLAYERS,
               'rules': {'penalty': GUESS_PENALTY, 'after_first': AFTER_FIRST_SOLVE, 'limit': ROUND_LIMIT,
                         'green': GREEN, 'orange': ORANGE}}
        guesses, rnd = {}, None
        if room['round']:
            rnd = _round(c, code, room['round'])
            guesses = _player_guesses(c, code, room['round'])
            first = None
            if rnd['first_solve'] is not None:
                first = next((p['name'] for p in players for g in guesses.get(p['id'], [])
                              if all(s == 'correct' for s in g['result']) and abs(g['at'] - rnd['first_solve']) < 1e-6), None)
            out['round_info'] = {'started': rnd['started'], 'deadline': _deadline(rnd), 'ended': rnd['ended'],
                                 'first_solver': first}
            mine = guesses.get(me['id'], [])
            out['my_guesses'] = [{'word': g['word'], 'result': g['result']} for g in mine]
        out['players'] = [{
            'id': p['id'], 'name': p['name'], 'ready': bool(p['ready']), 'away': p['id'] not in active_ids,
            'rows': len(guesses.get(p['id'], [])), 'done': _done(guesses.get(p['id'], [])),
            'solved': any(all(s == 'correct' for s in g['result']) for g in guesses.get(p['id'], [])),
        } for p in players if not p['left_game']]
        if room['state'] in ('round_over', 'finished'):
            out['answer'] = ANSWERS[rnd['answer']]
            out['results'] = round_results(c, code, room['round'], players)
        if room['round'] and room['state'] != 'lobby':
            out['standings'] = standings(c, room, players)
    return jsonify(out)


@bp.post('/<code>/ready')
def ready(code):
    code, body, now = code.upper(), request.get_json(silent=True) or {}, time.time()
    with Tx() as c:
        me = _player(c, code, body.get('token'))
        if not me:
            return _err('Not in this game', 404)
        room = c.execute('SELECT * FROM rooms WHERE code = ?', (code,)).fetchone()
        if room['state'] not in ('lobby', 'round_over'):
            return _err('Not waiting for players right now', 409)
        c.execute('UPDATE players SET ready = ?, seen = ? WHERE id = ?', (1 if body.get('ready', True) else 0, now, me['id']))
        _advance(c, room, now)
    return jsonify(ok=True)


@bp.post('/<code>/guess')
def guess(code):
    code, body, now = code.upper(), request.get_json(silent=True) or {}, time.time()
    word = str(body.get('guess', '')).lower()
    with Tx() as c:
        me = _player(c, code, body.get('token'))
        if not me:
            return _err('Not in this game', 404)
        room = c.execute('SELECT * FROM rooms WHERE code = ?', (code,)).fetchone()
        rnd = _round(c, code, room['round']) if room['round'] else None
        if room['state'] != 'round' or not rnd:
            return _err('This word is over', 409)
        if now < rnd['started']:
            return _err('Wait for the countdown', 409)
        if now >= _deadline(rnd):
            _advance(c, room, now)
            return _err("Time's up", 409)
        mine = _player_guesses(c, code, room['round']).get(me['id'], [])
        if _done(mine):
            return _err('You are done with this word', 409)
        error = check_word(word)
        if error:
            return _err(error, 422)
        result = score(word, ANSWERS[rnd['answer']])
        c.execute('INSERT INTO guesses (room, n, player, word, result, at) VALUES (?, ?, ?, ?, ?, ?)',
                  (code, room['round'], me['id'], word, json.dumps(result), now))
        solved = all(s == 'correct' for s in result)
        if solved and rnd['first_solve'] is None:
            c.execute('UPDATE rounds SET first_solve = ? WHERE room = ? AND n = ?', (now, code, room['round']))
        c.execute('UPDATE players SET seen = ? WHERE id = ?', (now, me['id']))
        _advance(c, room, now)
    return jsonify(result=result, solved=solved, row=len(mine) + 1)


@bp.post('/<code>/leave')
def leave(code):
    code, body, now = code.upper(), request.get_json(silent=True) or {}, time.time()
    with Tx() as c:
        me = _player(c, code, body.get('token'))
        if me:
            c.execute('UPDATE players SET left_game = 1, ready = 0 WHERE id = ?', (me['id'],))
            room = c.execute('SELECT * FROM rooms WHERE code = ?', (code,)).fetchone()
            _advance(c, room, now)
    return jsonify(ok=True)
