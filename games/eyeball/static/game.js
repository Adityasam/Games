import {
  angleError, angleFromPoint, clampAngle, dailyScore, formatDeg, layout, roundScore,
} from './rules.js';
import { loadDailyProgress, saveDailyProgress, saveDailyResult } from 'shared/storage.js';
import { getStreak, recordCompletion } from 'shared/streak.js';
import { bindShareButton, renderResults, scoreEmoji } from 'shared/results.js';

const GAME_ID = 'eyeball';
const TITLE = 'Eyeball';
const HINT = 'Drag to turn the arm. No protractor!';
const DEFAULT_CONFIG = {
  scoring: { points_per_degree: 4 },
  controls: { fine_step: 1, repeat_delay_ms: 350, repeat_interval_ms: 50, reveal_ms: 700 },
};

const $ = (id) => document.getElementById(id);
const app = document.querySelector('.app');
const canvas = $('board');
const ctx = canvas.getContext('2d');
const stage = $('stage');
const css = getComputedStyle(document.documentElement);
const color = (name) => css.getPropertyValue(name).trim();
const COLORS = { ink: color('--ink'), target: color('--eb-target'), miss: color('--eb-miss'), arc: color('--eb-arc') };
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

// progress: { puzzle, date, rounds: [{ target, angle, error, score }], current: { index, angle } }
const state = {
  mode: 'daily',      // daily | practice
  puzzle: null,       // payload from /api/puzzle/today
  progress: null,
  config: DEFAULT_CONFIG,
  round: null,        // { target, start }
  angle: 90,          // the player's arm
  phase: 'loading',   // loading | aim | anim | result | done
  result: null,       // { target, angle, error, score, t }
  dragId: null,
  practiceToken: 0,
};
const view = { w: 0, h: 0, fig: null };

// ---------- canvas ----------

function resize() {
  const w = stage.clientWidth, h = stage.clientHeight;
  if (!w || !h) return;
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  ctx.setTransform(canvas.width / w, 0, 0, canvas.height / h, 0, 0);
  Object.assign(view, { w, h, fig: layout(w, h) });
  draw();
}

function watchDpr() {
  matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`)
    .addEventListener('change', () => { resize(); watchDpr(); }, { once: true });
}

const RAD = Math.PI / 180;
const tip = (angle, len) => [view.fig.vx + Math.cos(angle * RAD) * len, view.fig.vy - Math.sin(angle * RAD) * len];

function line(from, to, { color = COLORS.ink, width = 5, dash = [], alpha = 1 } = {}) {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  ctx.setLineDash(dash);
  ctx.beginPath();
  ctx.moveTo(...from);
  ctx.lineTo(...to);
  ctx.stroke();
  ctx.restore();
}

// Filled wedge between two angles, around the vertex.
function wedge(a0, a1, radius, fill, alpha = 1) {
  const lo = Math.min(a0, a1), hi = Math.max(a0, a1);
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.beginPath();
  ctx.moveTo(view.fig.vx, view.fig.vy);
  ctx.arc(view.fig.vx, view.fig.vy, radius, -hi * RAD, -lo * RAD);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.restore();
}

function dot([x, y], r, fill) {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = COLORS.ink;
  ctx.stroke();
}

function draw() {
  if (!view.fig) return;
  const { vx, vy, arm, base } = view.fig;
  ctx.clearRect(0, 0, view.w, view.h);
  if (!state.round) return;
  const V = [vx, vy];
  const aiming = state.phase === 'aim';

  // The angle being made, shaded near the vertex (no numbers until it's locked).
  wedge(0, state.angle, arm * 0.3, COLORS.arc);
  line(V, [vx + base, vy]);

  if (state.result) {
    const { target, t } = state.result;
    const ease = 1 - (1 - t) ** 3;
    wedge(state.angle, target, arm * 0.92, COLORS.miss, 0.35 * ease);
    line(V, tip(target, arm), { color: COLORS.target, width: 4, dash: [10, 8], alpha: ease });
  }

  const end = tip(state.angle, arm);
  line(V, end);
  dot(V, 6, COLORS.ink);
  if (aiming) dot(end, 11, '#fff');
}

// ---------- input ----------

function setAngle(a) {
  state.angle = Math.round(clampAngle(a) * 10) / 10;
  canvas.setAttribute('aria-valuenow', String(Math.round(state.angle)));
  draw();
}

function saveCurrent() {
  if (state.mode !== 'daily' || state.phase !== 'aim') return;
  state.progress.current = { index: state.progress.rounds.length, angle: state.angle };
  saveDailyProgress(GAME_ID, state.progress);
}

function pointAngle(e) {
  const r = canvas.getBoundingClientRect();
  return angleFromPoint(e.clientX - r.left - view.fig.vx, e.clientY - r.top - view.fig.vy);
}

function bindPointer() {
  canvas.addEventListener('pointerdown', (e) => {
    if (state.phase !== 'aim' || !e.isPrimary) return;
    e.preventDefault();
    canvas.setPointerCapture(e.pointerId);
    state.dragId = e.pointerId;
    setAngle(pointAngle(e));
  });
  canvas.addEventListener('pointermove', (e) => {
    if (state.phase !== 'aim' || e.pointerId !== state.dragId) return;
    e.preventDefault();
    setAngle(pointAngle(e));
  });
  const end = (e) => {
    if (e.pointerId !== state.dragId) return;
    state.dragId = null;
    saveCurrent();
  };
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', end);
  canvas.addEventListener('touchmove', (e) => e.preventDefault(), { passive: false });
}

// Fine-adjust buttons repeat while held.
function bindNudges() {
  const { fine_step: step, repeat_delay_ms: delay, repeat_interval_ms: every } = state.config.controls;
  let timer = null;
  const stop = () => {
    if (timer == null) return;
    clearTimeout(timer);
    clearInterval(timer);
    timer = null;
    saveCurrent();
  };
  for (const btn of document.querySelectorAll('[data-turn]')) {
    const dir = Number(btn.dataset.turn);
    const turn = () => { if (state.phase === 'aim') setAngle(state.angle + dir * step); };
    btn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      stop();
      turn();
      timer = setTimeout(() => { timer = setInterval(turn, every); }, delay);
    });
    btn.addEventListener('click', (e) => { if (e.detail === 0) { turn(); saveCurrent(); } }); // keyboard
    for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) btn.addEventListener(ev, stop);
  }
}

function bindKeys() {
  document.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const step = state.config.controls.fine_step * (e.shiftKey ? 5 : 1);
    const dir = { ArrowLeft: 1, ArrowUp: 1, ArrowRight: -1, ArrowDown: -1 }[e.key];
    if (dir && state.phase === 'aim') {
      e.preventDefault();
      setAngle(state.angle + dir * step);
      saveCurrent();
    } else if (e.key === 'Enter' && state.phase === 'aim' && !e.target.closest?.('button, a')) {
      e.preventDefault();
      submit();
    }
  });
}

// ---------- game flow ----------

function setHint(text) { $('hint').textContent = text; }

function showRound(round, label, angle = round.start) {
  state.round = round;
  state.result = null;
  state.phase = 'aim';
  $('play').hidden = false;
  $('results').hidden = true;
  $('verdict').hidden = true;
  $('controls').hidden = false;
  $('round-label').textContent = label;
  $('target').textContent = `${round.target}°`;
  $('mode-btn').textContent = state.mode === 'daily' ? 'Practice' : 'Daily';
  setHint(HINT);
  setAngle(angle);
}

const dailyDone = () => state.progress.rounds.length >= state.puzzle.rounds.length;

function startDailyRound() {
  state.mode = 'daily';
  const i = state.progress.rounds.length;
  const cur = state.progress.current;
  const angle = cur?.index === i ? cur.angle : undefined;
  showRound(state.puzzle.rounds[i], `Angle ${i + 1} of ${state.puzzle.rounds.length}`, angle);
}

async function startPractice() {
  state.mode = 'practice';
  const token = ++state.practiceToken;
  state.phase = 'loading';
  $('verdict').hidden = true;
  try {
    const res = await fetch(app.dataset.practiceUrl, { cache: 'no-store' });
    if (!res.ok) throw new Error(res.statusText);
    const round = await res.json();
    if (token !== state.practiceToken || state.mode !== 'practice') return;
    showRound(round, 'Practice');
  } catch {
    if (token === state.practiceToken) setHint("Couldn't load a practice angle. Try again.");
  }
}

function backToDaily() {
  state.mode = 'daily';
  state.practiceToken++;
  if (dailyDone()) showResults();
  else startDailyRound();
}

function submit() {
  if (state.phase !== 'aim') return;
  const { target } = state.round;
  const angle = state.angle;
  const error = Math.round(angleError(angle, target) * 10) / 10;
  const score = roundScore(error, state.config.scoring);
  state.result = { target, angle, error, score, t: 0 };

  if (state.mode === 'daily') {
    // Saved before the reveal: a refresh can't take it back.
    state.progress.rounds.push({ target, angle, error, score });
    state.progress.current = null;
    saveDailyProgress(GAME_ID, state.progress);
    if (dailyDone()) finishDaily();
  }

  state.phase = 'anim';
  $('controls').hidden = true;
  setHint('');
  const ms = reduceMotion ? 0 : state.config.controls.reveal_ms;
  const start = performance.now();
  const step = (now) => {
    state.result.t = ms ? Math.min(1, (now - start) / ms) : 1;
    draw();
    if (state.result.t < 1) requestAnimationFrame(step);
    else showVerdict();
  };
  requestAnimationFrame(step);
}

function quip(error) {
  if (error < 0.5) return 'Bullseye!';
  if (error < 2) return 'Sharp eye.';
  if (error < 5) return 'Close.';
  if (error < 10) return 'Not bad.';
  return 'Squint harder.';
}

function showVerdict() {
  state.phase = 'result';
  const { target, angle, error, score } = state.result;
  $('off').textContent = formatDeg(error);
  $('you').textContent = formatDeg(angle);
  $('was').textContent = `${target}°`;
  $('round-score').textContent = `${score} pts`;
  $('quip').textContent = quip(error);
  $('next-btn').textContent = state.mode === 'practice' ? 'New angle' : dailyDone() ? 'See results' : 'Next angle';
  $('verdict').hidden = false;
  setHint('Dashed line: the target.');
  $('next-btn').focus({ preventScroll: true });
}

function onNext() {
  if (state.phase !== 'result') return;
  if (state.mode === 'practice') startPractice();
  else if (dailyDone()) showResults();
  else startDailyRound();
}

// ---------- results ----------

const totalScore = () => dailyScore(state.progress.rounds.map((r) => r.score));
const meanError = () => {
  const r = state.progress.rounds;
  return r.reduce((s, x) => s + x.error, 0) / r.length;
};

function finishDaily() {
  recordCompletion(GAME_ID, state.puzzle.puzzle);
  saveDailyResult(GAME_ID, state.puzzle.puzzle, totalScore(), 100);
}

function showResults() {
  state.mode = 'daily';
  state.phase = 'done';
  finishDaily();
  $('play').hidden = true;
  $('results').hidden = false;
  $('mode-btn').textContent = 'Practice';
  renderResults({
    gameId: GAME_ID,
    puzzle: state.puzzle.puzzle,
    title: `Puzzle #${state.puzzle.puzzle} · avg ${formatDeg(meanError())} off`,
    score: totalScore(),
    rows: state.progress.rounds.map((r, i) => [`${i + 1}. ${r.target}°`, formatDeg(r.angle), String(r.score)]),
  });
}

function shareText() {
  const { rounds } = state.progress;
  const streak = getStreak(GAME_ID, state.puzzle.puzzle).current;
  return [
    `${TITLE} #${state.puzzle.puzzle} 📐 ${totalScore()}/100`,
    rounds.map((r) => `${scoreEmoji(r.score / 100)} ${r.score}`).join('  '),
    `avg ${formatDeg(meanError())} off`,
    streak > 1 ? `🔥 ${streak}-day streak` : null,
  ].filter(Boolean).join('\n');
}

// ---------- boot ----------

async function init() {
  new ResizeObserver(resize).observe(stage);
  watchDpr();
  resize();
  bindPointer();
  bindKeys();
  $('submit-btn').addEventListener('click', submit);
  $('next-btn').addEventListener('click', onNext);
  bindShareButton(() => ({ title: TITLE, text: shareText(), url: app.dataset.shareUrl }));
  $('practice-btn').addEventListener('click', startPractice);
  $('mode-btn').addEventListener('click', (e) => {
    e.currentTarget.blur();
    if (state.phase === 'anim') return;
    if (state.mode === 'daily') startPractice();
    else backToDaily();
  });
  addEventListener('pagehide', saveCurrent);

  try {
    const res = await fetch(app.dataset.puzzleUrl, { cache: 'no-store' });
    if (!res.ok) throw new Error(res.statusText);
    state.puzzle = await res.json();
  } catch {
    $('round-label').textContent = 'Offline?';
    setHint("Couldn't load today's angles. Refresh to try again.");
    return;
  }
  state.config = { ...DEFAULT_CONFIG, ...state.puzzle.config };
  bindNudges();
  state.progress = loadDailyProgress(GAME_ID, state.puzzle.puzzle, { date: state.puzzle.date, rounds: [], current: null });
  $('mode-btn').disabled = false;
  if (dailyDone()) showResults();
  else startDailyRound();
}

init();
