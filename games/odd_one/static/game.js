import { roundScore, dailyScore, formatSeconds, ROUND_MAX } from './scoring.js';
import { loadDailyProgress, saveDailyProgress, saveDailyResult } from 'shared/storage.js';
import { getStreak, recordCompletion } from 'shared/streak.js';
import { bindShareButton, renderResults, scoreEmoji } from 'shared/results.js';

const GAME_ID = 'odd-one';
const TITLE = 'Odd One';
const TYPE_LABELS = { shade: 'Shade', rotation: 'Rotation', size: 'Size', corners: 'Corners' };
const HINT = "Tap the one tile that's different.";
const COUNTDOWN_MS = 700;   // per "3, 2, 1" step
const PAUSE_MS = 900;       // "Round 2" card between rounds
const FOUND_MS = 700;       // highlight before moving on
const REVEAL_MS = 1500;     // show the odd tile after running out of points
const TICK_MS = 100;

const $ = (id) => document.getElementById(id);
const app = document.querySelector('.app');
const grid = $('grid');
const overlay = $('overlay');
const overlayText = $('overlay-text');
const startBtn = $('start-btn');

// A run is one 5-round set: today's daily (persisted) or a practice set (memory only).
// progress: { puzzle, date, type, rounds: [{ seconds, wrong, score, revealed }],
//             current: { index, startedAt, wrong: [tileIndex...] } | null }
const state = {
  mode: 'daily',       // 'daily' | 'practice'
  daily: null,         // { puzzle, progress } for today
  run: null,           // { puzzle, progress, persist }
  phase: 'loading',    // loading | ready | intro | playing | between | done
  tiles: [],
  timer: null,
  practiceType: null,  // forced type from ?practice=<type>
  token: 0,            // cancels stale timeouts/fetches when the mode changes
};

// ---------- helpers ----------

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const roundCount = (run) => run.puzzle.rounds.length;
const isDone = (run) => run.progress.rounds.length >= roundCount(run);
const total = (run) => dailyScore(run.progress.rounds.map((r) => r.score));

function save(run) {
  if (run.persist) saveDailyProgress(GAME_ID, run.progress);
}

function setHint(text, warn = false) {
  const el = $('hint');
  el.textContent = text;
  el.classList.remove('warn');
  if (warn) {
    void el.offsetWidth;
    el.classList.add('warn');
  }
}

function setOverlay(html, { count = false, button = null } = {}) {
  overlay.hidden = false;
  grid.replaceChildren(); // never keep tiles in the DOM while they're covered
  overlayText.innerHTML = html;
  overlayText.classList.toggle('count', count);
  startBtn.hidden = !button;
  if (button) startBtn.textContent = button;
}

function setHud(seconds, points) {
  $('timer').textContent = formatSeconds(seconds);
  $('points').textContent = points;
}

function setLabels(run) {
  const i = Math.min(run.progress.rounds.length, roundCount(run) - 1);
  const n = run.puzzle.rounds[i].grid;
  const prefix = state.mode === 'practice' ? 'Practice' : `Round ${i + 1} of ${roundCount(run)}`;
  $('round-label').textContent = `${prefix} · ${n}×${n}`;
  $('tag').textContent = TYPE_LABELS[run.puzzle.type] ?? run.puzzle.type;
  $('tag').hidden = false;
}

function setModeButton() {
  const btn = $('mode-btn');
  btn.textContent = state.mode === 'daily' ? 'Practice' : 'Daily';
  // Leaving mid-daily would let the clock run unseen, so wait until it's done.
  const midDaily = state.mode === 'daily' && state.daily
    && (state.daily.progress.current || (state.daily.progress.rounds.length && !isDone(state.daily)));
  btn.disabled = !state.daily || Boolean(midDaily) || state.phase === 'intro';
  btn.title = midDaily ? "Finish today's puzzle first" : '';
}

function show(view) {
  $('play').hidden = view !== 'play';
  $('results').hidden = view !== 'results';
}

// ---------- round flow ----------

function enterRun(run) {
  state.run = run;
  clearInterval(state.timer);
  show('play');
  setHud(0, ROUND_MAX);
  setHint(HINT);
  if (isDone(run)) {
    if (run.persist) showResults();
    return;
  }
  setLabels(run);
  const { current, rounds } = run.progress;
  if (current && current.index === rounds.length) {
    showGrid(); // resumed after a refresh: the clock never stopped
  } else if (rounds.length === 0) {
    state.phase = 'ready';
    setOverlay(state.mode === 'daily'
      ? `Today: ${TYPE_LABELS[run.puzzle.type]}<small>5 rounds · find the odd tile fast</small>`
      : `Practice: ${TYPE_LABELS[run.puzzle.type]}<small>Doesn't count toward your streak</small>`,
    { button: 'Start' });
  } else {
    intro(false);
  }
  setModeButton();
}

async function intro(countdown) {
  const token = ++state.token;
  const run = state.run;
  state.phase = 'intro';
  setModeButton();
  setLabels(run);
  if (countdown) {
    for (const n of ['3', '2', '1']) {
      setOverlay(n, { count: true });
      await sleep(COUNTDOWN_MS);
      if (token !== state.token) return;
    }
  } else {
    const n = run.puzzle.rounds[run.progress.rounds.length].grid;
    setOverlay(`Round ${run.progress.rounds.length + 1}<small>${n}×${n}</small>`);
    await sleep(PAUSE_MS);
    if (token !== state.token) return;
  }
  // The clock starts only now, as the grid appears.
  run.progress.current = { index: run.progress.rounds.length, startedAt: Date.now(), wrong: [] };
  save(run);
  showGrid();
}

function tileStyle(style) {
  return [
    `--fill:${style.color.hex}`,
    `--size:${style.size}`,
    `--radius:${style.radius}`,
    `--rot:${style.rotation}deg`,
  ].join(';');
}

function showGrid() {
  const run = state.run;
  const { current } = run.progress;
  const round = run.puzzle.rounds[current.index];
  const n = round.grid;
  state.phase = 'playing';
  setModeButton();
  setHint(HINT);

  const base = tileStyle(round.base);
  const odd = tileStyle(round.odd);
  grid.dataset.n = n;
  grid.style.setProperty('--n', n);
  grid.setAttribute('aria-label', `${n} by ${n} tiles`);
  state.tiles = Array.from({ length: n * n }, (_, i) => {
    const tile = document.createElement('button');
    tile.type = 'button';
    tile.className = 'tile';
    tile.tabIndex = i === 0 ? 0 : -1;
    tile.setAttribute('aria-label', `Row ${Math.floor(i / n) + 1}, column ${(i % n) + 1}`);
    tile.style.cssText = i === round.odd_index ? odd : base;
    const shape = document.createElement('span');
    shape.className = `shape ${round.base.shape}`;
    shape.setAttribute('aria-hidden', 'true');
    tile.append(shape);
    if (current.wrong.includes(i)) tile.classList.add('tried');
    tile.addEventListener('click', () => tap(i));
    return tile;
  });
  overlay.hidden = true;
  grid.replaceChildren(...state.tiles);

  clearInterval(state.timer);
  tick();
  if (state.phase === 'playing') state.timer = setInterval(tick, TICK_MS);
}

function elapsed() {
  return Math.max(0, (Date.now() - state.run.progress.current.startedAt) / 1000);
}

function tick() {
  const { current } = state.run.progress;
  const seconds = elapsed();
  const points = roundScore(seconds, current.wrong.length);
  setHud(seconds, points);
  if (points <= 0) endRound(false);
}

function tap(i) {
  if (state.phase !== 'playing') return;
  const run = state.run;
  const { current } = run.progress;
  const round = run.puzzle.rounds[current.index];
  if (i === round.odd_index) {
    endRound(true);
    return;
  }
  if (current.wrong.includes(i)) return; // repeat tap on the same wrong tile
  current.wrong.push(i);
  save(run);

  const tile = state.tiles[i];
  tile.classList.remove('miss');
  void tile.offsetWidth;
  tile.classList.add('miss', 'tried');
  const badge = document.createElement('span');
  badge.className = 'penalty';
  badge.textContent = '-5';
  badge.setAttribute('aria-hidden', 'true');
  tile.append(badge);
  setTimeout(() => badge.remove(), 900);
  setHint('Not that one. -5', true);
  tick();
}

function endRound(found) {
  clearInterval(state.timer);
  const run = state.run;
  const { current } = run.progress;
  const round = run.puzzle.rounds[current.index];
  const seconds = elapsed();
  const score = found ? roundScore(seconds, current.wrong.length) : 0;
  run.progress.rounds.push({
    seconds: Math.round(seconds * 10) / 10, wrong: current.wrong.length, score, revealed: !found,
  });
  run.progress.current = null;
  save(run);
  if (run.persist && isDone(run)) finishDaily();

  state.phase = 'between';
  setHud(seconds, score);
  const oddTile = state.tiles[round.odd_index];
  oddTile?.classList.add(found ? 'found' : 'revealed');
  setHint(found ? `Found it! +${score}` : 'Out of points. There it was.', !found);

  const token = ++state.token;
  setTimeout(() => {
    if (token !== state.token) return;
    if (!isDone(run)) intro(false);
    else if (run.persist) showResults();
    else practiceSummary(run);
  }, found ? FOUND_MS : REVEAL_MS);
}

// ---------- keyboard: arrow keys move between tiles ----------

grid.addEventListener('keydown', (e) => {
  const i = state.tiles.indexOf(document.activeElement);
  if (i < 0) return;
  const n = Number(grid.dataset.n);
  const moves = {
    ArrowLeft: -1, ArrowRight: 1, ArrowUp: -n, ArrowDown: n,
    Home: -(i % n), End: n - 1 - (i % n),
  };
  if (!(e.key in moves)) return;
  e.preventDefault();
  const j = Math.min(state.tiles.length - 1, Math.max(0, i + moves[e.key]));
  state.tiles[i].tabIndex = -1;
  state.tiles[j].tabIndex = 0;
  state.tiles[j].focus();
});

// ---------- practice ----------

async function startPractice() {
  state.mode = 'practice';
  const token = ++state.token;
  clearInterval(state.timer);
  state.phase = 'loading';
  show('play');
  setModeButton();
  setOverlay('Loading…');
  try {
    const url = new URL(app.dataset.practiceUrl, location.href);
    if (state.practiceType) url.searchParams.set('type', state.practiceType);
    const res = await fetch(url, { cache: 'no-store' });
    if (!res.ok) throw new Error(res.statusText);
    const puzzle = await res.json();
    if (token !== state.token) return;
    enterRun({ puzzle, progress: { type: puzzle.type, rounds: [], current: null }, persist: false });
  } catch {
    if (token !== state.token) return;
    state.run = null;
    state.phase = 'ready';
    setOverlay("Couldn't load practice.", { button: 'Try again' });
  }
}

function practiceSummary(run) {
  state.phase = 'ready';
  setOverlay(`${total(run)}/100<small>Practice · ${TYPE_LABELS[run.puzzle.type]}</small>`, { button: 'Play again' });
  setModeButton();
}

function backToDaily() {
  state.mode = 'daily';
  state.token++;
  enterRun(state.daily);
}

// ---------- results ----------

function finishDaily() {
  // Both idempotent; re-run on every visit so the home page stays in sync.
  const { puzzle } = state.daily;
  recordCompletion(GAME_ID, puzzle.puzzle);
  saveDailyResult(GAME_ID, puzzle.puzzle, total(state.daily), 100);
}

function showResults() {
  state.mode = 'daily';
  state.phase = 'done';
  clearInterval(state.timer);
  finishDaily();
  show('results');
  setModeButton();
  const { puzzle, progress } = state.daily;
  renderResults({
    gameId: GAME_ID,
    puzzle: puzzle.puzzle,
    title: `Puzzle #${puzzle.puzzle} · ${TYPE_LABELS[puzzle.type]} · ${puzzle.date}`,
    score: total(state.daily),
    rows: progress.rounds.map((r, i) => {
      const n = puzzle.rounds[i].grid;
      return [
        `${i + 1}. ${n}×${n}`,
        r.revealed ? 'missed' : formatSeconds(r.seconds),
        r.wrong ? `${r.wrong} wrong` : '–',
        String(r.score),
      ];
    }),
  });
}

function shareText() {
  const { puzzle, progress } = state.daily;
  const streak = getStreak(GAME_ID, puzzle.puzzle).current;
  const secs = progress.rounds.reduce((s, r) => s + r.seconds, 0);
  return [
    `${TITLE} #${puzzle.puzzle} · ${TYPE_LABELS[puzzle.type]} 🔍 ${total(state.daily)}/100`,
    progress.rounds.map((r) => scoreEmoji(r.score / ROUND_MAX)).join(''),
    `⏱ ${formatSeconds(secs)}`,
    streak > 1 ? `🔥 ${streak}-day streak` : null,
  ].filter(Boolean).join('\n');
}

// ---------- boot ----------

async function init() {
  startBtn.addEventListener('click', () => {
    if (state.phase !== 'ready') return;
    const needsSet = !state.run || state.run.persist || isDone(state.run);
    if (state.mode === 'practice' && needsSet) startPractice();
    else intro(true);
  });
  $('practice-btn').addEventListener('click', startPractice);
  $('mode-btn').addEventListener('click', () => {
    if (state.mode === 'daily') startPractice();
    else backToDaily();
  });
  bindShareButton(() => ({ title: TITLE, text: shareText(), url: app.dataset.shareUrl }));

  try {
    const res = await fetch(app.dataset.puzzleUrl, { cache: 'no-store' });
    if (!res.ok) throw new Error(res.statusText);
    const puzzle = await res.json();
    const progress = loadDailyProgress(GAME_ID, puzzle.puzzle,
      { date: puzzle.date, type: puzzle.type, rounds: [], current: null });
    state.daily = { puzzle, progress, persist: true };
  } catch {
    $('round-label').textContent = 'Offline?';
    setOverlay("Couldn't load today's puzzle.<small>Refresh to try again.</small>");
    return;
  }

  // ?practice=shade|rotation|size|corners jumps straight into practice of that type.
  const forced = new URLSearchParams(location.search).get('practice');
  if (forced !== null) {
    state.practiceType = forced in TYPE_LABELS ? forced : null;
    startPractice();
  } else {
    enterRun(state.daily);
  }
}

init();
