// Hidden Word: board, keyboard, reveal animations, hard mode, daily results and practice.
// The answer stays on the server; every guess is scored by the API.
import { dailyPoints, hardModeError, keyStates, recordPractice, shareGrid, RANK } from './rules.js';
import { gameKey, loadJSON, saveJSON, loadDailyProgress, saveDailyProgress, saveDailyResult } from 'shared/storage.js';
import { recordCompletion } from 'shared/streak.js';
import { bindShareButton, renderResults } from 'shared/results.js';
import { initVersus } from './mp.js';

const GAME_ID = 'hidden-word';
const TITLE = 'Hidden Word';
const $ = (s) => document.querySelector(s);
const app = $('.app');
const L = Number(app.dataset.length), T = Number(app.dataset.turns);
const API = app.dataset.apiUrl;          // e.g. /hidden-word/api
const SHARE_URL = app.dataset.shareUrl;
const rows = [...document.querySelectorAll('#board .row')];
const keyEls = {};
document.querySelectorAll('#keyboard .key').forEach((k) => { keyEls[k.dataset.key] = k; });

const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const STAGGER = reduceMotion ? 0 : 300; // ms between tile flips
const WIN_WORDS = ['Genius!', 'Brilliant!', 'Great!', 'Nice one!', 'Good!', 'Phew!'];

const KEYS = {
  settings: gameKey(GAME_ID, 'settings'),
  practice: gameKey(GAME_ID, 'practice'),
  practiceStats: gameKey(GAME_ID, 'practice-stats'),
  seenHelp: gameKey(GAME_ID, 'seen-help'),
};
const settings = loadJSON(KEYS.settings, {}) || {};

// A solo game: { guesses: [], results: [], over, won, answer, hard }
// plus { puzzle } for the daily word or { token } for a practice word.
let mode = 'daily';      // daily | practice
let daily = null;        // today's progress, once loaded
let game = null;         // the game on screen
let current = '';        // letters typed in the active row
let busy = false;        // request or animation running
let versus = null;       // key handler while a versus session owns the board (mp.js)

const saveSettings = () => saveJSON(KEYS.settings, settings);
function saveGame(g = game) {
  if (g.puzzle) saveDailyProgress(GAME_ID, g);
  else saveJSON(KEYS.practice, g);
}

// ---------- toasts ----------
function toast(msg, ms = 1000) {
  const node = document.createElement('div');
  node.className = 'toast';
  node.textContent = msg;
  $('#toasts').prepend(node);
  if (ms > 0) {
    setTimeout(() => {
      node.classList.add('fade');
      node.addEventListener('transitionend', () => node.remove(), { once: true });
      setTimeout(() => node.remove(), 600); // in case transitions are off
    }, ms);
  }
  return node;
}
const clearToasts = () => { $('#toasts').replaceChildren(); };

// ---------- animations ----------
function animate(node, name) {
  if (reduceMotion) return Promise.resolve();
  return new Promise((resolve) => {
    node.dataset.anim = '';
    void node.offsetWidth; // restart if the same animation runs again
    node.dataset.anim = name;
    const done = () => { node.dataset.anim = ''; resolve(); };
    node.addEventListener('animationend', done, { once: true });
    setTimeout(done, 1200); // safety net (tab hidden etc.)
  });
}

function revealRow(r, result) {
  const tiles = [...rows[r].children];
  return Promise.all(tiles.map((t, i) => new Promise((resolve) => {
    setTimeout(async () => {
      if (reduceMotion) { t.dataset.state = result[i]; return resolve(); }
      await new Promise((res) => {
        t.dataset.anim = 'flip-in';
        t.addEventListener('animationend', res, { once: true });
        setTimeout(res, 400);
      });
      t.dataset.state = result[i]; // colour switches while the tile is edge-on
      await animate(t, 'flip-out');
      resolve();
    }, i * STAGGER);
  })));
}

function bounceRow(r) {
  [...rows[r].children].forEach((t, i) => setTimeout(() => animate(t, 'bounce'), i * 100));
}

// ---------- rendering ----------
function setTile(t, letter, state) {
  t.textContent = letter || '';
  t.dataset.state = state;
}

function clearKeys() {
  Object.values(keyEls).forEach((k) => { delete k.dataset.state; });
}

function colourKeys(guess, result) {
  [...guess].forEach((ch, i) => {
    const k = keyEls[ch];
    if (k && (RANK[result[i]] || 0) > (RANK[k.dataset.state] || 0)) k.dataset.state = result[i];
  });
}

function render() {
  if (versus) return;
  rows.forEach((row, r) => {
    [...row.children].forEach((t, c) => {
      if (game && r < game.guesses.length) setTile(t, game.guesses[r][c], game.results[r][c]);
      else if (game && r === game.guesses.length && !game.over) setTile(t, current[c], current[c] ? 'tbd' : 'empty');
      else setTile(t, '', 'empty');
    });
  });
  clearKeys();
  if (game) Object.entries(keyStates(game.guesses, game.results)).forEach(([ch, s]) => { if (keyEls[ch]) keyEls[ch].dataset.state = s; });
  renderChrome();
}

function renderChrome() {
  const solo = !versus;
  const label = !game ? 'Loading…' : game.puzzle ? `Puzzle #${game.puzzle}` : 'Practice';
  $('#round-label').textContent = versus ? 'Versus' : `${label}${game?.hard ? ' · Hard' : ''}`;
  $('#mode-btn').textContent = mode === 'daily' ? 'Practice' : 'Daily';
  $('#mode-btn').disabled = !solo;
  $('#mode-btn').hidden = !solo;
  $('#btn-new').hidden = !(solo && mode === 'practice');
  const over = solo && game?.over;
  $('#keyboard').hidden = !!over;
  $('#results').hidden = !(over && game.puzzle && game.panel);
  $('#practice-end').hidden = !(over && !game.puzzle && game.panel);
  if (!$('#results').hidden) fillResults();
  if (!$('#practice-end').hidden) fillPracticeEnd();
}

// ---------- daily ----------
async function loadDaily() {
  try {
    const res = await fetch(app.dataset.puzzleUrl, { cache: 'no-store' });
    if (!res.ok) throw new Error(res.status);
    const { puzzle } = await res.json();
    daily = loadDailyProgress(GAME_ID, puzzle, {
      guesses: [], results: [], over: false, won: false, answer: null, hard: !!settings.hard,
    });
    if (daily.over) daily.panel = true;
    return true;
  } catch {
    return false;
  }
}

async function startDaily() {
  mode = 'daily';
  current = '';
  clearToasts();
  if (!daily && !(await loadDaily())) {
    game = null;
    render();
    $('#round-label').textContent = "Couldn't load today's word";
    $('#mode-btn').disabled = false;
    return;
  }
  if (mode !== 'daily') return; // switched away while loading
  game = daily;
  render();
}

function fillResults() {
  const n = game.guesses.length;
  const score = dailyPoints(game.won, n);
  renderResults({
    gameId: GAME_ID,
    puzzle: game.puzzle,
    title: `${TITLE} #${game.puzzle}`,
    score,
    rows: [[game.won ? `Solved in ${n}/${T}` : 'Not solved', (game.answer || '').toUpperCase(), `${score} pts`]],
  });
}

function finishDaily(g) {
  const score = dailyPoints(g.won, g.guesses.length);
  saveDailyResult(GAME_ID, g.puzzle, score, 100);
  recordCompletion(GAME_ID, g.puzzle);
}

bindShareButton(() => {
  const g = daily;
  const n = g.guesses.length;
  const contrast = document.documentElement.classList.contains('contrast');
  return {
    title: TITLE,
    text: `${TITLE} #${g.puzzle} ${g.won ? n : 'X'}/${T}${g.hard ? '*' : ''} · ${dailyPoints(g.won, n)}/100\n\n${shareGrid(g.results, contrast)}`,
    url: SHARE_URL,
  };
});

// ---------- practice ----------
async function newPractice() {
  busy = true;
  clearToasts();
  try {
    const res = await fetch(`${API}/practice/new`, { method: 'POST' });
    const { token } = await res.json();
    game = { token, guesses: [], results: [], over: false, won: false, answer: null, hard: !!settings.hard };
    current = '';
    saveGame();
  } catch {
    toast('Connection problem, try again', 2000);
  } finally {
    busy = false;
  }
  render();
}

async function startPractice() {
  mode = 'practice';
  current = '';
  clearToasts();
  const saved = loadJSON(KEYS.practice);
  if (saved?.token && Array.isArray(saved.guesses)) {
    game = saved;
    if (game.over) game.panel = true;
    render();
  } else {
    await newPractice();
  }
}

function finishPractice(g) {
  const stats = recordPractice(loadJSON(KEYS.practiceStats, {}) || {}, g.won, g.guesses.length, T);
  saveJSON(KEYS.practiceStats, stats);
}

function fillPracticeEnd() {
  const stats = { played: 0, wins: 0, streak: 0, maxStreak: 0, dist: Array(T).fill(0), ...loadJSON(KEYS.practiceStats, {}) };
  $('#pe-title').textContent = game.won ? `Solved in ${game.guesses.length}/${T}` : 'Out of guesses. The word was';
  $('#pe-answer').replaceChildren(...[...(game.answer || '')].map((ch) => {
    const t = document.createElement('span');
    t.className = 'tile';
    t.dataset.state = game.won ? 'correct' : 'absent';
    t.textContent = ch;
    return t;
  }));
  $('#pe-played').textContent = stats.played;
  $('#pe-win').textContent = stats.played ? Math.round((stats.wins / stats.played) * 100) : 0;
  $('#pe-streak').textContent = stats.streak;
  $('#pe-max').textContent = stats.maxStreak;
  const max = Math.max(1, ...stats.dist);
  const now = game.won ? game.guesses.length : 0;
  $('#pe-dist').replaceChildren(...stats.dist.map((n, i) => {
    const row = document.createElement('div');
    row.className = 'dist-row';
    row.innerHTML = `<span class="n">${i + 1}</span><div class="bar${now === i + 1 ? ' now' : ''}" style="width:${Math.max(8, (n / max) * 100)}%">${n}</div>`;
    return row;
  }));
}

// New word mid-game counts as a loss (otherwise the streak means nothing).
async function requestNewPractice() {
  if (busy || mode !== 'practice') return;
  let answer = null;
  if (game && !game.over && game.guesses.length) {
    if (!confirm('Start a new word? This one will count as a loss.')) return;
    try {
      const res = await fetch(`${API}/practice/giveup`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: game.token }),
      });
      ({ answer } = await res.json());
    } catch { /* still start a new one */ }
    finishPractice({ ...game, won: false });
  }
  closeModals();
  await newPractice();
  if (answer) toast(`The word was ${answer.toUpperCase()}`, 2500);
}

// ---------- playing ----------
function addLetter(ch) {
  if (busy || !game || game.over || current.length >= L) return;
  current += ch;
  const t = rows[game.guesses.length].children[current.length - 1];
  setTile(t, ch, 'tbd');
  animate(t, 'pop');
}

function removeLetter() {
  if (busy || !game || game.over || !current.length) return;
  current = current.slice(0, -1);
  setTile(rows[game.guesses.length].children[current.length], '', 'empty');
}

const shake = () => animate(rows[game.guesses.length], 'shake');

async function submit() {
  if (busy || !game || game.over) return;
  if (current.length < L) { shake(); return toast('Not enough letters'); }
  if (game.hard) {
    const err = hardModeError(game.guesses, game.results, current);
    if (err) { shake(); return toast(err); }
  }
  busy = true;
  const g = game, guess = current, turn = g.guesses.length + 1;
  const [url, body] = g.puzzle
    ? [`${API}/guess`, { puzzle: g.puzzle, guess, turn }]
    : [`${API}/practice/guess`, { token: g.token, guess, turn }];
  let data, res;
  try {
    res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    data = await res.json();
  } catch {
    busy = false;
    return toast('Connection problem, try again', 2000);
  }
  if (res.status === 422) { busy = false; shake(); return toast(data.error); }
  if (!res.ok) {
    busy = false;
    toast(data.error || 'Something went wrong', 2000);
    if (!g.puzzle) return newPractice();
    return;
  }

  const r = g.guesses.length;
  await revealRow(r, data.result);
  g.guesses.push(guess);
  g.results.push(data.result);
  if (game === g) {
    current = '';
    colourKeys(guess, data.result);
  }
  if (data.solved || data.answer) {
    g.over = true;
    g.won = data.solved;
    g.answer = data.answer || guess;
    (g.puzzle ? finishDaily : finishPractice)(g);
  }
  saveGame(g);
  busy = false;
  if (!g.over) return;

  // Results appear after the celebration, unless the player has moved on.
  const showLater = (ms) => setTimeout(() => {
    g.panel = true;
    if (game === g && !versus) renderChrome();
  }, ms);
  if (g.won) {
    toast(WIN_WORDS[turn - 1], 2000);
    bounceRow(r);
    showLater(2000);
  } else {
    toast(g.answer.toUpperCase(), 2500);
    showLater(1600);
  }
}

// ---------- modals ----------
function openModal(sel) {
  closeModals();
  const d = $(sel);
  if (!d.open) d.showModal();
  d.focus(); // focus the dialog itself, so the close button doesn't show a focus ring
}
function closeModals() { document.querySelectorAll('dialog[open]').forEach((d) => d.close()); }
document.querySelectorAll('dialog').forEach((d) => {
  d.querySelector('.close').addEventListener('click', () => d.close());
  d.addEventListener('click', (e) => { if (e.target === d) d.close(); }); // backdrop
});

// ---------- settings ----------
function syncSwitches() {
  $('#set-hard').setAttribute('aria-checked', String(!!(game ? game.hard : settings.hard)));
  $('#set-contrast').setAttribute('aria-checked', String(document.documentElement.classList.contains('contrast')));
}
$('#set-hard').addEventListener('click', () => {
  const on = !(game ? game.hard : settings.hard);
  if (on && game && game.guesses.length && !game.over) {
    return toast('Hard mode can only be turned on before the first guess', 2000);
  }
  settings.hard = on;
  saveSettings();
  if (game && !game.over) { game.hard = on; saveGame(); }
  syncSwitches();
  renderChrome();
});
$('#set-contrast').addEventListener('click', () => {
  settings.contrast = !document.documentElement.classList.contains('contrast');
  document.documentElement.classList.toggle('contrast', settings.contrast);
  saveSettings();
  syncSwitches();
});

// ---------- input ----------
function press(key) {
  if (versus) return versus(key);
  if (key === 'enter') submit();
  else if (key === 'backspace') removeLetter();
  else if (/^[a-z]$/.test(key)) addLetter(key);
}
$('#keyboard').addEventListener('click', (e) => {
  const k = e.target.closest('.key');
  if (!k) return;
  k.blur(); // so a later physical Enter doesn't "click" this button again
  press(k.dataset.key);
});
document.addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey || document.querySelector('dialog[open]')) return;
  if (e.target.closest?.('input, select, textarea')) return;
  const key = e.key.toLowerCase();
  if (key === 'enter' || key === 'backspace' || /^[a-z]$/.test(key)) {
    // Enter always submits: a closed dialog hands focus back to the button that opened it,
    // and that button must not swallow the guess. (Space still presses focused buttons.)
    e.preventDefault();
    press(key);
  }
});

$('#btn-help').addEventListener('click', () => openModal('#modal-help'));
$('#btn-settings').addEventListener('click', () => { syncSwitches(); openModal('#modal-settings'); });
$('#btn-new').addEventListener('click', requestNewPractice);
$('#pe-again').addEventListener('click', requestNewPractice);
$('#practice-btn').addEventListener('click', () => { if (!busy) startPractice(); });
$('#mode-btn').addEventListener('click', (e) => {
  e.currentTarget.blur(); // typing would otherwise leave a focus ring on it
  if (busy || versus) return;
  if (mode === 'daily') startPractice();
  else startDaily();
});

// ---------- start ----------
// Shared with mp.js: same board, keyboard, animations and dialogs.
const versusApi = initVersus({
  rows, L, T, api: `${API}/mp`, shareUrl: SHARE_URL,
  store: {
    get: (k, d) => loadJSON(gameKey(GAME_ID, k), d),
    set: (k, v) => saveJSON(gameKey(GAME_ID, k), v),
  },
  toast, clearToasts, animate, revealRow, bounceRow, setTile, colourKeys, clearKeys, openModal, closeModals,
  setInputHandler: (fn) => {
    versus = fn;
    document.body.classList.toggle('mp-on', !!fn);
    renderChrome();
  },
  renderSolo: () => { // back to the solo word
    current = '';
    if (game) return render();
    if (daily) { mode = 'daily'; game = daily; return render(); }
    startDaily();
  },
});

const joining = new URLSearchParams(location.search).has('join');
if (!versusApi.active()) await startDaily();
else await loadDaily();
if (!loadJSON(KEYS.seenHelp, false) && !joining && !versusApi.active()) {
  saveJSON(KEYS.seenHelp, true);
  openModal('#modal-help');
}
