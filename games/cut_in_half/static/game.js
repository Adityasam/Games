import {
  cutPolygon, nearestPerfectCut, roundScore, dailyScore, formatSplit,
} from './geometry.js';
import { loadDailyProgress, saveDailyProgress, saveDailyResult } from 'shared/storage.js';
import { getStreak, recordCompletion } from 'shared/streak.js';
import {
  bindShareButton, el, renderResults, scoreEmoji,
} from 'shared/results.js';

const GAME_ID = 'cut-in-half';
const TITLE = 'Cut It in Half';
const ROUNDS = 3;
const LABELS = { convex: 'Convex', concave: 'Concave', irregular: 'Irregular' };
const HINT = 'Drag a line to split the shape 50/50.';
const MIN_DRAG_PX = 12;
const SLIDE = 0.035; // how far each half slides, in normalized units
const ANIM_MS = 650;

const $ = (id) => document.getElementById(id);
const app = document.querySelector('.app');
const canvas = $('board');
const ctx = canvas.getContext('2d');
const stage = $('stage');
const css = getComputedStyle(document.documentElement);
const color = (name) => css.getPropertyValue(name).trim();
const COLORS = {
  ink: color('--ink'), shape: color('--shape'), a: color('--side-a'), b: color('--side-b'),
};
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const state = {
  mode: 'daily',      // 'daily' | 'practice'
  puzzle: null,       // payload from /api/puzzle/today
  progress: null,     // { puzzle, date, rounds: [...] } persisted in localStorage
  shape: null,        // { difficulty, points }
  phase: 'loading',   // loading | aim | drag | anim | result
  drag: null,         // { id, a, b, x0, y0 }
  cut: null,          // { a, b, percent, score, perfect, t }
  practiceToken: 0,
};
const view = { size: 0, pad: 0, scale: 1 };

// ---------- canvas sizing (high-DPI, resize-safe) ----------

function resize() {
  const size = stage.clientWidth;
  if (!size) return;
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(size * dpr);
  canvas.height = Math.round(size * dpr);
  view.size = size;
  view.pad = Math.round(size * 0.04);
  view.scale = size - 2 * view.pad;
  ctx.setTransform(canvas.width / size, 0, 0, canvas.height / size, 0, 0);
  draw();
}

function watchDpr() {
  // Fires when the window moves to a screen with a different pixel ratio.
  matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`)
    .addEventListener('change', () => { resize(); watchDpr(); }, { once: true });
}

const toPx = ([x, y]) => [view.pad + x * view.scale, view.pad + y * view.scale];

function toNorm(e) {
  const r = canvas.getBoundingClientRect();
  return [(e.clientX - r.left - view.pad) / view.scale, (e.clientY - r.top - view.pad) / view.scale];
}

// ---------- drawing ----------

function tracePoly(points) {
  ctx.beginPath();
  points.forEach((p, i) => {
    const [x, y] = toPx(p);
    if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y);
  });
  ctx.closePath();
}

// Endpoints far outside the canvas, so a segment reads as an infinite line.
function lineThrough(a, b) {
  const A = toPx(a);
  const B = toPx(b);
  const len = Math.hypot(B[0] - A[0], B[1] - A[1]) || 1;
  const k = (view.size * 3) / len;
  const dx = (B[0] - A[0]) * k;
  const dy = (B[1] - A[1]) * k;
  return [[A[0] - dx, A[1] - dy], [A[0] + dx, A[1] + dy]];
}

function strokeLine([P, Q], { width = 2, dash = [], alpha = 1 } = {}) {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = COLORS.ink;
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  ctx.setLineDash(dash);
  ctx.beginPath();
  ctx.moveTo(...P);
  ctx.lineTo(...Q);
  ctx.stroke();
  ctx.restore();
}

function fillShape(points, fill) {
  tracePoly(points);
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.lineJoin = 'round';
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = COLORS.ink;
  ctx.stroke();
}

// One side of the cut, drawn by clipping the whole polygon to a half-plane:
// exact for concave shapes, however many pieces land on that side.
function drawHalf(sign, fill, offset) {
  const { a, b } = state.cut;
  const [P, Q] = lineThrough(a, b);
  const len = Math.hypot(Q[0] - P[0], Q[1] - P[1]);
  const nx = (-(Q[1] - P[1]) / len) * sign; // +sign = left side (see geometry.sideOf)
  const ny = ((Q[0] - P[0]) / len) * sign;
  const far = view.size * 4;

  ctx.save();
  ctx.translate(nx * offset * view.scale, ny * offset * view.scale);
  ctx.beginPath();
  ctx.moveTo(...P);
  ctx.lineTo(...Q);
  ctx.lineTo(Q[0] + nx * far, Q[1] + ny * far);
  ctx.lineTo(P[0] + nx * far, P[1] + ny * far);
  ctx.closePath();
  ctx.clip();
  fillShape(state.shape.points, fill);
  // Outline the fresh cut edge, only where it runs through the shape.
  tracePoly(state.shape.points);
  ctx.clip();
  strokeLine([P, Q], { width: 5 });
  ctx.restore();
}

function draw() {
  if (!view.size) return;
  ctx.clearRect(0, 0, view.size, view.size);
  if (!state.shape) return;

  if (state.phase === 'anim' || state.phase === 'result') {
    const t = state.cut.t;
    const ease = 1 - (1 - t) ** 3;
    drawHalf(1, COLORS.a, SLIDE * ease);
    drawHalf(-1, COLORS.b, SLIDE * ease);
    if (state.phase === 'result' && state.cut.perfect) {
      strokeLine(lineThrough(state.cut.perfect.a, state.cut.perfect.b), { width: 2, dash: [9, 8], alpha: 0.85 });
    }
    return;
  }

  fillShape(state.shape.points, COLORS.shape);

  if (state.phase === 'drag' && state.drag) {
    const { a, b } = state.drag;
    strokeLine(lineThrough(a, b), { width: 1.5, dash: [4, 7], alpha: 0.35 });
    const A = toPx(a);
    const B = toPx(b);
    strokeLine([A, B], { width: 3 });
    for (const [x, y] of [A, B]) {
      ctx.beginPath();
      ctx.arc(x, y, 6, 0, Math.PI * 2);
      ctx.fillStyle = '#fff';
      ctx.fill();
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = COLORS.ink;
      ctx.stroke();
    }
  }
}

// ---------- input ----------

function bindPointer() {
  canvas.addEventListener('pointerdown', (e) => {
    if (state.phase !== 'aim' || !e.isPrimary) return;
    e.preventDefault();
    canvas.setPointerCapture(e.pointerId);
    const p = toNorm(e);
    state.drag = { id: e.pointerId, a: p, b: p, x0: e.clientX, y0: e.clientY };
    state.phase = 'drag';
    setHint(HINT);
    draw();
  });

  canvas.addEventListener('pointermove', (e) => {
    if (state.phase !== 'drag' || e.pointerId !== state.drag.id) return;
    e.preventDefault();
    state.drag.b = toNorm(e);
    draw();
  });

  const end = (e, cancelled) => {
    if (state.phase !== 'drag' || e.pointerId !== state.drag.id) return;
    const { a, b, x0, y0 } = state.drag;
    state.drag = null;
    state.phase = 'aim';
    if (cancelled || Math.hypot(e.clientX - x0, e.clientY - y0) < MIN_DRAG_PX) {
      draw();
      return;
    }
    makeCut(a, b);
  };
  canvas.addEventListener('pointerup', (e) => end(e, false));
  canvas.addEventListener('pointercancel', (e) => end(e, true));
  // Belt and braces for browsers that ignore touch-action.
  canvas.addEventListener('touchmove', (e) => e.preventDefault(), { passive: false });
}

// ---------- game flow ----------

function setHint(text, warn = false) {
  const el = $('hint');
  el.textContent = text;
  el.classList.toggle('warn', false);
  if (warn) {
    void el.offsetWidth; // restart the nudge animation
    el.classList.add('warn');
  }
}

function showRound(shape, label) {
  state.shape = shape;
  state.cut = null;
  state.drag = null;
  state.phase = 'aim';
  $('play').hidden = false;
  $('results').hidden = true;
  $('verdict').hidden = true;
  $('round-label').textContent = label;
  $('tag').textContent = LABELS[shape.difficulty] ?? shape.difficulty;
  $('tag').hidden = false;
  $('mode-btn').textContent = state.mode === 'daily' ? 'Practice' : 'Daily';
  setHint(HINT);
  draw();
}

function startDailyRound() {
  state.mode = 'daily';
  const i = state.progress.rounds.length;
  showRound(state.puzzle.shapes[i], `Round ${i + 1} of ${ROUNDS}`);
}

function dailyDone() {
  return state.progress.rounds.length >= ROUNDS;
}

async function startPractice() {
  state.mode = 'practice';
  const token = ++state.practiceToken;
  state.phase = 'loading';
  $('verdict').hidden = true;
  try {
    const res = await fetch(app.dataset.practiceUrl, { cache: 'no-store' });
    if (!res.ok) throw new Error(res.statusText);
    const shape = await res.json();
    if (token !== state.practiceToken || state.mode !== 'practice') return;
    showRound(shape, 'Practice');
  } catch {
    if (token === state.practiceToken) setHint("Couldn't load a practice shape. Try again.", true);
  }
}

function backToDaily() {
  state.mode = 'daily';
  state.practiceToken++;
  if (dailyDone()) showResults();
  else startDailyRound();
}

function makeCut(a, b) {
  const result = cutPolygon(state.shape.points, a, b);
  if (!result.hit) {
    setHint('Missed the shape! Try again.', true);
    draw();
    return;
  }
  const percent = result.leftPercent;
  const score = roundScore(percent);
  state.cut = { a, b, percent, score, perfect: nearestPerfectCut(state.shape.points, a, b), t: 0 };

  if (state.mode === 'daily') {
    // Persist before animating: a refresh can't undo a cut.
    state.progress.rounds.push({ difficulty: state.shape.difficulty, a, b, percent, score });
    saveDailyProgress(GAME_ID, state.progress);
    if (dailyDone()) finishDaily();
  }

  state.phase = 'anim';
  setHint('');
  const start = performance.now();
  const step = (now) => {
    state.cut.t = reduceMotion ? 1 : Math.min(1, (now - start) / ANIM_MS);
    draw();
    if (state.cut.t < 1) requestAnimationFrame(step);
    else showVerdict();
  };
  requestAnimationFrame(step);
}

function quip(score) {
  if (score >= 99) return 'Perfect!';
  if (score >= 95) return 'Razor sharp.';
  if (score >= 85) return 'Nice cut.';
  if (score >= 65) return 'Not bad.';
  return 'Ouch.';
}

function showVerdict() {
  state.phase = 'result';
  const { percent, score } = state.cut;
  const [l, r] = formatSplit(percent);
  $('split-a').textContent = l;
  $('split-b').textContent = r;
  $('round-score').textContent = `${score.toFixed(1)} pts`;
  $('quip').textContent = quip(score);
  const next = $('next-btn');
  if (state.mode === 'practice') next.textContent = 'New shape';
  else next.textContent = dailyDone() ? 'See results' : 'Next round';
  $('verdict').hidden = false;
  setHint('Dashed line: the perfect cut at your angle.');
  draw();
}

function onNext() {
  if (state.phase !== 'result') return;
  if (state.mode === 'practice') startPractice();
  else if (dailyDone()) showResults();
  else startDailyRound();
}

// ---------- results ----------

const totalScore = () => dailyScore(state.progress.rounds.map((r) => r.score));

function finishDaily() {
  // Both idempotent; also re-run on every visit so the home page stays in sync.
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
    title: `Puzzle #${state.puzzle.puzzle} · ${state.puzzle.date}`,
    score: totalScore(),
    rows: state.progress.rounds.map((r, i) => {
      const [l, rr] = formatSplit(r.percent);
      const split = el('span', 'r-split');
      split.append(el('span', 'side-a', l), ' / ', el('span', 'side-b', rr));
      return [`${i + 1}. ${LABELS[r.difficulty] ?? r.difficulty}`, split, r.score.toFixed(1)];
    }),
  });
}

function shareText() {
  const { rounds } = state.progress;
  const streak = getStreak(GAME_ID, state.puzzle.puzzle).current;
  return [
    `${TITLE} #${state.puzzle.puzzle} ✂️ ${totalScore()}/100`,
    rounds.map((r) => `${scoreEmoji(r.score / 100)} ${Math.round(r.score)}`).join('  '),
    streak > 1 ? `🔥 ${streak}-day streak` : null,
  ].filter(Boolean).join('\n');
}

// ---------- boot ----------

async function init() {
  new ResizeObserver(resize).observe(stage);
  watchDpr();
  resize();
  bindPointer();
  $('next-btn').addEventListener('click', onNext);
  bindShareButton(() => ({ title: TITLE, text: shareText(), url: app.dataset.shareUrl }));
  $('practice-btn').addEventListener('click', startPractice);
  $('mode-btn').addEventListener('click', () => {
    if (state.phase === 'anim' || state.phase === 'drag') return;
    if (state.mode === 'daily') startPractice();
    else backToDaily();
  });

  try {
    const res = await fetch(app.dataset.puzzleUrl, { cache: 'no-store' });
    if (!res.ok) throw new Error(res.statusText);
    state.puzzle = await res.json();
  } catch {
    $('round-label').textContent = 'Offline?';
    setHint("Couldn't load today's puzzle. Refresh to try again.", true);
    return;
  }

  state.progress = loadDailyProgress(GAME_ID, state.puzzle.puzzle, { date: state.puzzle.date, rounds: [] });
  $('mode-btn').disabled = false;
  if (dailyDone()) showResults();
  else startDailyRound();
}

init();
