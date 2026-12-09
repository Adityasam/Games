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
  controls: { reveal_ms: 900 },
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

// progress: { puzzle, date, rounds: [{ target, angle, error, score }] }
// The arm's angle is never exposed or saved mid-round: drag only, no counting degrees.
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
  touched: false,     // first drag of the round ends the idle pulse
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
const TAU = Math.PI * 2;
const tip = (angle, len) => [view.fig.vx + Math.cos(angle * RAD) * len, view.fig.vy - Math.sin(angle * RAD) * len];
const BRAND = [color('--brand') || '#f0650f', color('--brand-2') || '#f5a00b'];
const ease = (t) => 1 - (1 - t) ** 3;

// A thick rounded stroke, optionally with a gradient along it and a soft coloured glow.
function arm(from, to, { stroke = COLORS.ink, width = 7, glow = null, dash = [] } = {}) {
  ctx.save();
  if (glow) {
    ctx.shadowColor = glow;
    ctx.shadowBlur = 14;
  } else {
    ctx.shadowColor = 'rgba(24, 23, 46, 0.18)';
    ctx.shadowBlur = 6;
    ctx.shadowOffsetY = 2;
  }
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  ctx.setLineDash(dash);
  if (Array.isArray(stroke)) {
    const g = ctx.createLinearGradient(...from, ...to);
    g.addColorStop(0, stroke[0]);
    g.addColorStop(1, stroke[1]);
    ctx.strokeStyle = g;
  } else {
    ctx.strokeStyle = stroke;
  }
  ctx.beginPath();
  ctx.moveTo(...from);
  ctx.lineTo(...to);
  ctx.stroke();
  ctx.restore();
}

// Wedge between two angles around the vertex, fading outward, with an arc on its rim.
function wedge(a0, a1, radius, rgb, { fill = 0.28, rim = 0.9, rimWidth = 2.5 } = {}) {
  const { vx, vy } = view.fig;
  const lo = Math.min(a0, a1), hi = Math.max(a0, a1);
  if (hi - lo < 0.05) return;
  ctx.save();
  const g = ctx.createRadialGradient(vx, vy, 0, vx, vy, radius);
  g.addColorStop(0, `rgba(${rgb}, ${fill})`);
  g.addColorStop(1, `rgba(${rgb}, ${fill * 0.35})`);
  ctx.beginPath();
  ctx.moveTo(vx, vy);
  ctx.arc(vx, vy, radius, -hi * RAD, -lo * RAD);
  ctx.closePath();
  ctx.fillStyle = g;
  ctx.fill();
  ctx.beginPath();
  ctx.arc(vx, vy, radius, -hi * RAD, -lo * RAD);
  ctx.strokeStyle = `rgba(${rgb}, ${rim})`;
  ctx.lineWidth = rimWidth;
  ctx.lineCap = 'round';
  ctx.stroke();
  ctx.restore();
}

const hexRgb = (hex) => {
  const n = parseInt(hex.replace('#', ''), 16);
  return `${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}`;
};
const RGB = { brand: hexRgb(BRAND[0]), target: hexRgb(COLORS.target), miss: hexRgb(COLORS.miss) };

function circle([x, y], r, fill, { ring = null, ringWidth = 3, shadow = null } = {}) {
  ctx.save();
  if (shadow) { ctx.shadowColor = shadow; ctx.shadowBlur = 12; ctx.shadowOffsetY = 2; }
  ctx.beginPath();
  ctx.arc(x, y, r, 0, TAU);
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.restore();
  if (ring) {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, TAU);
    ctx.lineWidth = ringWidth;
    ctx.strokeStyle = ring;
    ctx.stroke();
  }
}

// The grab handle: white knob, gradient ring, brand centre. Grows while held; pulses until first touch.
function knob(at, now) {
  const held = state.dragId != null;
  const r = held ? 16 : 13;
  if (!state.touched) {
    const p = reduceMotion ? 0.5 : (now % 1600) / 1600;
    ctx.save();
    ctx.globalAlpha = 0.35 * (1 - p);
    circle(at, r + 6 + 16 * p, BRAND[0]);
    ctx.restore();
  } else if (held) {
    ctx.save();
    ctx.globalAlpha = 0.18;
    circle(at, r + 12, BRAND[0]);
    ctx.restore();
  }
  const g = ctx.createLinearGradient(at[0] - r, at[1] - r, at[0] + r, at[1] + r);
  g.addColorStop(0, BRAND[0]);
  g.addColorStop(1, BRAND[1]);
  circle(at, r, '#fff', { ring: g, ringWidth: 4, shadow: 'rgba(24, 23, 46, 0.25)' });
  circle(at, 4.5, BRAND[0]);
}

function label(text, [x, y], rgb) {
  ctx.save();
  ctx.font = '800 13px ui-rounded, "Segoe UI Variable Display", system-ui, sans-serif';
  const w = ctx.measureText(text).width + 14;
  const bx = Math.min(view.w - w / 2 - 6, Math.max(w / 2 + 6, x));
  const by = Math.min(view.h - 16, Math.max(16, y));
  ctx.shadowColor = `rgba(${rgb}, 0.5)`;
  ctx.shadowBlur = 10;
  ctx.beginPath();
  ctx.roundRect(bx - w / 2, by - 11, w, 22, 11);
  ctx.fillStyle = `rgb(${rgb})`;
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.fillStyle = '#fff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, bx, by + 1);
  ctx.restore();
}

function draw(now = performance.now()) {
  if (!view.fig) return;
  const { vx, vy, arm: len, base } = view.fig;
  ctx.clearRect(0, 0, view.w, view.h);
  if (!state.round) return;
  const V = [vx, vy];

  // Soft glow around the corner.
  const glow = ctx.createRadialGradient(vx, vy, 0, vx, vy, len * 1.1);
  glow.addColorStop(0, `rgba(${RGB.brand}, 0.10)`);
  glow.addColorStop(1, `rgba(${RGB.brand}, 0)`);
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, view.w, view.h);

  // The angle being made (no numbers until it's locked).
  wedge(0, state.angle, len * 0.3, RGB.brand);

  // Reveal: the target line sweeps from the player's arm to the answer, filling the gap in red.
  let target = null;
  if (state.result) {
    const k = ease(state.result.t);
    target = state.angle + (state.result.target - state.angle) * k;
    wedge(state.angle, target, len * 0.94, RGB.miss, { fill: 0.34, rim: 0.9, rimWidth: 2.5 });
  }

  arm(V, [vx + base, vy]);
  if (target != null) {
    arm(V, tip(target, len), { stroke: COLORS.target, width: 5, glow: `rgba(${RGB.target}, 0.6)`, dash: [12, 9] });
    circle(tip(target, len), 6, COLORS.target, { ring: '#fff', ringWidth: 2.5 });
  }

  const end = tip(state.angle, len);
  arm(V, end, { stroke: BRAND, glow: `rgba(${RGB.brand}, 0.45)` });

  // Pivot cap.
  circle(V, 10, '#fff', { ring: COLORS.ink, ringWidth: 3, shadow: 'rgba(24, 23, 46, 0.2)' });
  circle(V, 3.5, COLORS.ink);

  if (state.phase === 'aim') knob(end, now);
  else circle(end, 6, BRAND[1], { ring: '#fff', ringWidth: 2.5 });

  if (state.result && state.result.t >= 1 && state.result.error >= 0.5) {
    const mid = (state.angle + state.result.target) / 2;
    label(`${formatDeg(state.result.error)} off`, tip(mid, len + 34), RGB.miss);
  }
}

// Keeps the idle pulse running until the first touch of the round.
let pulseFrame = 0;
function pulse() {
  if (pulseFrame || reduceMotion) return;
  const step = (now) => {
    pulseFrame = 0;
    if (state.phase !== 'aim' || state.touched) return;
    draw(now);
    pulseFrame = requestAnimationFrame(step);
  };
  pulseFrame = requestAnimationFrame(step);
}

// ---------- input ----------

function setAngle(a) {
  state.angle = Math.round(clampAngle(a) * 10) / 10;
  draw();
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
    state.touched = true;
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
    draw();
  };
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', end);
  canvas.addEventListener('touchmove', (e) => e.preventDefault(), { passive: false });
}

// Enter submits. There are no keys or buttons that turn the arm: stepping a degree at a
// time would let players count their way to the exact answer.
function bindKeys() {
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && state.phase === 'aim' && !e.target.closest?.('button, a')) {
      e.preventDefault();
      submit();
    }
  });
}

// ---------- game flow ----------

function setHint(text) { $('hint').textContent = text; }

function showRound(round, label) {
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
  state.touched = false;
  setAngle(round.start);
  pulse();
}

const dailyDone = () => state.progress.rounds.length >= state.puzzle.rounds.length;

function startDailyRound() {
  state.mode = 'daily';
  const i = state.progress.rounds.length;
  showRound(state.puzzle.rounds[i], `Angle ${i + 1} of ${state.puzzle.rounds.length}`);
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
  state.progress = loadDailyProgress(GAME_ID, state.puzzle.puzzle, { date: state.puzzle.date, rounds: [] });
  $('mode-btn').disabled = false;
  if (dailyDone()) showResults();
  else startDailyRound();
}

init();
