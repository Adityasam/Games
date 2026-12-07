import {
  projectCubes, shadowMask, compareMasks, overlapScore, roundScore, timeFactor, dailyScore,
  normalizeYaw, clampPitch,
} from './silhouette.js';
import { ShadowView, hasWebGL, PALETTE } from './view.js';
import { loadDailyProgress, saveDailyProgress, saveDailyResult } from 'shared/storage.js';
import { getStreak, recordCompletion } from 'shared/streak.js';
import { bindShareButton, renderResults, scoreEmoji } from 'shared/results.js';

const GAME_ID = 'shadow-match';
const TITLE = 'Shadow Match';
const LABELS = { easy: 'Easy', medium: 'Medium', hard: 'Hard' };
const HINT = 'Fill the outline with the shadow. Be quick!';
const SAVE_DELAY_MS = 250;

const $ = (id) => document.getElementById(id);
const app = document.querySelector('.app');
const stage = $('stage');
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// progress: { puzzle, date,
//             rounds: [{ id, difficulty, yaw, pitch, overlap, missing, extra, seconds, match, score }],
//             current: { index, yaw, pitch, startedAt } | null }
// startedAt (epoch ms) is saved the moment the round starts, so a refresh can't reset the clock.
const state = {
  mode: 'daily',      // 'daily' | 'practice'
  daily: null,        // { puzzle, progress }
  config: null,       // raster / scoring / controls from the API
  round: null,        // { id, difficulty, cubes, target, start }
  rot: { yaw: 0, pitch: 0 },
  targetMask: null,
  phase: 'loading',   // loading | ready | aim | anim | result | done | broken
  startedAt: 0,       // epoch ms when the current round's clock started
  view: null,
  token: 0,
  saveTimer: 0,
};

// ---------- helpers ----------

function setHint(text, warn = false) {
  const el = $('hint');
  el.textContent = text;
  el.classList.remove('warn');
  if (warn) {
    void el.offsetWidth;
    el.classList.add('warn');
  }
}

function show(view) {
  $('play').hidden = view !== 'play';
  $('results').hidden = view !== 'results';
}

const dailyDone = () => state.daily.progress.rounds.length >= state.daily.puzzle.rounds.length;
const totalScore = () => dailyScore(state.daily.progress.rounds.map((r) => r.score));
const raster = () => state.config.raster;
const elapsed = () => Math.max(0, (Date.now() - state.startedAt) / 1000);

function formatTime(seconds) {
  const s = Math.floor(seconds);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function tickTimer() {
  const el = $('timer');
  const running = state.phase === 'aim';
  el.classList.toggle('running', running);
  if (running) el.textContent = formatTime(elapsed());
}

function setModeButton() {
  const btn = $('mode-btn');
  btn.textContent = state.mode === 'daily' ? 'Practice' : 'Daily';
  // While a daily round's clock runs, leaving would let it tick unseen.
  const running = state.mode === 'daily' && (state.phase === 'aim' || state.phase === 'anim');
  btn.disabled = !state.daily || running;
  btn.title = running ? 'Lock this round first' : '';
}

function saveSoon() {
  clearTimeout(state.saveTimer);
  state.saveTimer = setTimeout(flushSave, SAVE_DELAY_MS);
}

function flushSave() {
  clearTimeout(state.saveTimer);
  if (state.daily) saveDailyProgress(GAME_ID, state.daily.progress);
}

// ---------- view ----------

function ensureView() {
  if (state.view) return true;
  if (!hasWebGL()) {
    broken('Shadow Match needs WebGL, which this browser or device has turned off. Try another browser, or enable hardware acceleration.');
    return false;
  }
  try {
    state.view = new ShadowView(stage, {
      extent: raster().extent,
      onContextLost: () => broken('The 3D view stopped (graphics context lost). Refresh to continue: your progress is saved.'),
    });
  } catch {
    broken('Shadow Match could not start 3D graphics on this device.');
    return false;
  }
  new ResizeObserver(() => state.view?.resize()).observe(stage);
  return true;
}

function broken(message) {
  state.phase = 'broken';
  $('gl-msg').textContent = message;
  $('gl-msg').hidden = false;
  $('controls').hidden = true;
  setHint('');
}

function applyRotation() {
  const { yaw, pitch } = state.rot;
  state.view.setRotation(yaw, pitch);
  state.view.drawShadow(projectCubes(state.round.cubes, yaw, pitch));
  if (state.mode === 'daily' && state.phase === 'aim') {
    state.daily.progress.current = {
      index: state.daily.progress.rounds.length, yaw, pitch, startedAt: state.startedAt,
    };
    saveSoon();
  }
}

function rotateBy(dYaw, dPitch) {
  if (state.phase !== 'aim') return;
  state.rot = {
    yaw: normalizeYaw(state.rot.yaw + dYaw),
    pitch: clampPitch(state.rot.pitch + dPitch),
  };
  applyRotation();
}

// ---------- rounds ----------

// startedAt: resume a running clock; null: wait for Start (or start now if autoStart).
function showRound(round, rot, label, { startedAt = null, autoStart = false } = {}) {
  if (!ensureView()) return;
  state.round = round;
  state.rot = { yaw: normalizeYaw(rot[0]), pitch: clampPitch(rot[1]) };
  state.targetMask = shadowMask(round.cubes, ...round.target, raster());
  state.view.setPuzzle(round.cubes, projectCubes(round.cubes, ...round.target));
  show('play');
  $('round-label').textContent = label;
  $('tag').textContent = LABELS[round.difficulty] ?? round.difficulty;
  $('tag').hidden = false;
  $('verdict').hidden = true;
  $('controls').hidden = false;
  setHint(HINT);
  state.view.setRotation(state.rot.yaw, state.rot.pitch);
  state.view.drawShadow(projectCubes(round.cubes, state.rot.yaw, state.rot.pitch));
  if (startedAt) beginRound(startedAt);
  else if (autoStart) beginRound(Date.now());
  else {
    state.phase = 'ready';
    $('ready-text').innerHTML = `${label} · ${LABELS[round.difficulty] ?? round.difficulty}`
      + '<small>The clock starts when you press Start.</small>';
    $('ready').hidden = false;
    $('controls').classList.add('waiting');
    $('timer').textContent = '0:00';
    tickTimer();
    setModeButton();
  }
}

function beginRound(startedAt) {
  state.startedAt = startedAt;
  state.phase = 'aim';
  $('ready').hidden = true;
  $('controls').classList.remove('waiting');
  applyRotation();
  if (state.mode === 'daily') flushSave(); // the start time must survive a refresh
  tickTimer();
  setModeButton();
}

function startDailyRound(autoStart = false) {
  state.mode = 'daily';
  const { puzzle, progress } = state.daily;
  const i = progress.rounds.length;
  const round = puzzle.rounds[i];
  const cur = progress.current?.index === i ? progress.current : null;
  const rot = cur ? [cur.yaw, cur.pitch] : round.start;
  showRound(round, rot, `Round ${i + 1} of ${puzzle.rounds.length}`,
    { startedAt: cur?.startedAt ?? null, autoStart });
}

async function startPractice(id = null) {
  state.mode = 'practice';
  const token = ++state.token;
  state.phase = 'loading';
  $('verdict').hidden = true;
  try {
    const url = new URL(app.dataset.practiceUrl, location.href);
    if (id) url.searchParams.set('id', id);
    const res = await fetch(url, { cache: 'no-store' });
    if (!res.ok) throw new Error(res.statusText);
    const data = await res.json();
    if (token !== state.token) return;
    state.config ??= data.config;
    showRound(data.round, data.round.start, 'Practice', { autoStart: true });
  } catch {
    if (token === state.token) setHint("Couldn't load a practice puzzle. Try again.", true);
  }
}

function backToDaily() {
  state.token++;
  state.mode = 'daily';
  if (dailyDone()) showResults();
  else startDailyRound();
}

function lock() {
  if (state.phase !== 'aim') return;
  const { cubes, target } = state.round;
  const { yaw, pitch } = state.rot;
  const mask = shadowMask(cubes, yaw, pitch, raster());
  const cmp = compareMasks(state.targetMask, mask);
  const seconds = Math.round(elapsed() * 10) / 10;
  const { scoring, timing } = state.config;
  const { difficulty } = state.round;
  const match = overlapScore(cmp.overlap, scoring);
  const factor = timeFactor(seconds, timing[difficulty], timing.min_factor);
  const score = roundScore(cmp.overlap, seconds, difficulty, scoring, timing);

  if (state.mode === 'daily') {
    const { progress } = state.daily;
    progress.rounds.push({
      id: state.round.id, difficulty: state.round.difficulty, yaw, pitch,
      overlap: cmp.overlap, missing: cmp.missing / cmp.union, extra: cmp.extra / cmp.union,
      seconds, match, score,
    });
    progress.current = null;
    flushSave(); // before anything else: a refresh can't undo a Lock
    if (dailyDone()) finishDaily();
  }

  state.phase = 'anim';
  tickTimer();
  $('timer').textContent = formatTime(seconds);
  setModeButton();
  $('controls').hidden = true;
  state.view.drawDiff(state.targetMask, mask, raster().size);
  showVerdict(cmp, { score, match, factor, seconds });
  animateTo(target[0], target[1]);
}

function showVerdict(cmp, { score, match, factor, seconds }) {
  const pct = (n) => `${Math.round((100 * n) / cmp.union)}%`;
  $('round-score').textContent = `${score} pts`;
  $('breakdown').textContent =
    `${Math.round(cmp.overlap * 100)}% match (${match} pts) × time ${formatTime(seconds)} (${Math.round(factor * 100)}%)`;
  $('leg-both').textContent = pct(cmp.both);
  $('leg-missing').textContent = pct(cmp.missing);
  $('leg-extra').textContent = pct(cmp.extra);
  const next = $('next-btn');
  if (state.mode === 'practice') next.textContent = 'New puzzle';
  else next.textContent = dailyDone() ? 'See results' : 'Next round';
  $('verdict').hidden = false;
  setHint('Now watch the blocks turn to the target pose.');
}

function animateTo(targetYaw, targetPitch) {
  const from = { ...state.rot };
  const dYaw = ((normalizeYaw(targetYaw) - from.yaw + 540) % 360) - 180; // shortest way round
  const dPitch = targetPitch - from.pitch;
  const duration = reduceMotion ? 0 : state.config.controls.lock_animation_ms;
  const start = performance.now();
  const token = state.token;
  const step = (now) => {
    if (token !== state.token || !state.view) return;
    const t = duration ? Math.min(1, (now - start) / duration) : 1;
    const e = t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2;
    state.view.setRotation(from.yaw + dYaw * e, from.pitch + dPitch * e);
    if (t < 1) requestAnimationFrame(step);
    else {
      state.phase = 'result';
      setModeButton();
      setHint('Colours show your shadow against the target.');
    }
  };
  requestAnimationFrame(step);
}

function onNext() {
  if (state.phase !== 'anim' && state.phase !== 'result') return;
  state.token++; // stops a running animation
  if (state.mode === 'practice') startPractice();
  else if (dailyDone()) showResults();
  else startDailyRound(true); // pressing Next is the start signal
}

// ---------- input: drag, fine buttons, arrow keys ----------

function bindControls() {
  let drag = null;
  stage.addEventListener('pointerdown', (e) => {
    if (state.phase !== 'aim' || !e.isPrimary) return;
    e.preventDefault();
    stage.setPointerCapture(e.pointerId);
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
  });
  stage.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    e.preventDefault();
    const k = state.config.controls.drag_degrees_per_px;
    rotateBy((e.clientX - drag.x) * k, (e.clientY - drag.y) * k);
    drag.x = e.clientX;
    drag.y = e.clientY;
  });
  const end = (e) => { if (drag && e.pointerId === drag.id) drag = null; };
  stage.addEventListener('pointerup', end);
  stage.addEventListener('pointercancel', end);
  stage.addEventListener('touchmove', (e) => e.preventDefault(), { passive: false });

  // Fine adjust: one step per tap, repeating while held.
  for (const btn of document.querySelectorAll('[data-turn]')) {
    const [dy, dp] = btn.dataset.turn.split(',').map(Number);
    let timer = 0;
    const stop = () => { clearTimeout(timer); clearInterval(timer); timer = 0; };
    btn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      const step = state.config.controls.fine_step_degrees;
      rotateBy(dy * step, dp * step);
      stop();
      timer = setTimeout(() => {
        timer = setInterval(() => rotateBy(dy * step, dp * step), state.config.controls.repeat_interval_ms);
      }, state.config.controls.repeat_delay_ms);
    });
    for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) btn.addEventListener(ev, stop);
    btn.addEventListener('contextmenu', (e) => e.preventDefault());
    // Keyboard activation (Enter/Space) arrives as a click with no pointerdown.
    btn.addEventListener('click', (e) => {
      if (e.detail === 0) rotateBy(dy * state.config.controls.fine_step_degrees, dp * state.config.controls.fine_step_degrees);
    });
  }

  document.addEventListener('keydown', (e) => {
    if (state.phase !== 'aim' || e.altKey || e.ctrlKey || e.metaKey) return;
    const step = state.config.controls.fine_step_degrees * (e.shiftKey ? 5 : 1);
    const moves = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    if (!(e.key in moves)) return;
    e.preventDefault();
    rotateBy(...moves[e.key]);
  });

  window.addEventListener('pagehide', flushSave);
  document.addEventListener('visibilitychange', () => { if (document.hidden) flushSave(); });
}

// ---------- results ----------

function finishDaily() {
  // Both idempotent; re-run on every visit so the home page stays in sync.
  recordCompletion(GAME_ID, state.daily.puzzle.puzzle);
  saveDailyResult(GAME_ID, state.daily.puzzle.puzzle, totalScore(), 100);
}

function showResults() {
  state.mode = 'daily';
  state.phase = 'done';
  state.view?.disposeObject();
  finishDaily();
  show('results');
  setModeButton();
  const { puzzle, progress } = state.daily;
  renderResults({
    gameId: GAME_ID,
    puzzle: puzzle.puzzle,
    title: `Puzzle #${puzzle.puzzle} · ${puzzle.date}`,
    score: totalScore(),
    rows: progress.rounds.map((r, i) => [
      `${i + 1}. ${LABELS[r.difficulty] ?? r.difficulty}`,
      `${Math.round(r.overlap * 100)}%`,
      r.seconds == null ? '–' : formatTime(r.seconds),
      String(r.score),
    ]),
  });
}

function shareText() {
  const { puzzle, progress } = state.daily;
  const streak = getStreak(GAME_ID, puzzle.puzzle).current;
  const timed = progress.rounds.every((r) => r.seconds != null);
  const total = progress.rounds.reduce((s, r) => s + (r.seconds ?? 0), 0);
  return [
    `${TITLE} #${puzzle.puzzle} 🔦 ${totalScore()}/100`,
    progress.rounds.map((r) => `${scoreEmoji(r.score / 100)} ${r.score}`).join('  '),
    timed ? `⏱ ${formatTime(total)}` : null,
    streak > 1 ? `🔥 ${streak}-day streak` : null,
  ].filter(Boolean).join('\n');
}

// ---------- boot ----------

async function init() {
  document.documentElement.style.setProperty('--sm-both', PALETTE.both);
  document.documentElement.style.setProperty('--sm-missing', PALETTE.missing);
  document.documentElement.style.setProperty('--sm-extra', PALETTE.extra);
  bindControls();
  $('lock-btn').addEventListener('click', lock);
  $('start-btn').addEventListener('click', () => { if (state.phase === 'ready') beginRound(Date.now()); });
  setInterval(tickTimer, 250);
  $('next-btn').addEventListener('click', onNext);
  $('practice-btn').addEventListener('click', () => startPractice());
  $('mode-btn').addEventListener('click', () => {
    if (state.mode === 'daily') startPractice();
    else backToDaily();
  });
  bindShareButton(() => ({ title: TITLE, text: shareText(), url: app.dataset.shareUrl }));

  try {
    const res = await fetch(app.dataset.puzzleUrl, { cache: 'no-store' });
    if (!res.ok) throw new Error(res.statusText);
    const puzzle = await res.json();
    state.config = puzzle.config;
    state.daily = {
      puzzle,
      progress: loadDailyProgress(GAME_ID, puzzle.puzzle, { date: puzzle.date, rounds: [], current: null }),
    };
  } catch {
    $('round-label').textContent = 'Offline?';
    setHint("Couldn't load today's puzzle. Refresh to try again.", true);
    return;
  }

  setModeButton();
  // Dev: ?practice=<pool id> opens that puzzle (link from the preview page).
  const forced = new URLSearchParams(location.search).get('practice');
  if (forced !== null) startPractice(forced || null);
  else if (dailyDone()) showResults();
  else startDailyRound();
}

init();
