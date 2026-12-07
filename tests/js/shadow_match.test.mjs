import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import {
  shadowMask, compareMasks, overlapScore, maskArea, dailyScore, normalizeYaw, clampPitch,
  timeFactor, roundScore,
} from '../../games/shadow_match/static/silhouette.js';

const root = new URL('../../games/shadow_match/', import.meta.url);
const config = JSON.parse(readFileSync(new URL('config.json', root), 'utf8'));
const opts = { ...config.raster, ...config.scoring };

const L = [[0, 0, 0], [1, 0, 0], [2, 0, 0], [0, 1, 0], [0, 0, 1], [2, 1, 1]];
const score = (cubes, a, b) =>
  overlapScore(compareMasks(shadowMask(cubes, ...a, opts), shadowMask(cubes, ...b, opts)).overlap, opts);

test('target rotation scores 100', () => {
  for (const rot of [[0, 0], [37, -12], [300, 75], [-45, 90]]) {
    assert.equal(score(L, rot, rot), 100);
  }
});

test('any rotation with the same shadow is correct (silhouette, not angle)', () => {
  // A single cube looks the same from the front and after a quarter turn.
  assert.equal(score([[0, 0, 0]], [0, 0], [90, 0]), 100);
  assert.equal(score([[0, 0, 0]], [0, 0], [180, 0]), 100);
});

test('overlap of 0.50 or less scores 0', () => {
  assert.equal(overlapScore(0.5, opts), 0);
  assert.equal(overlapScore(0.3, opts), 0);
  assert.equal(overlapScore(0, opts), 0);
  assert.equal(overlapScore(0.74, opts), 50);
  assert.equal(overlapScore(0.98, opts), 100);
  assert.equal(overlapScore(1, opts), 100);
  // A real pair with overlap <= 0.5 also scores 0.
  const a = shadowMask([[0, 0, 0], [1, 0, 0]], 0, 0, opts);
  const b = shadowMask([[0, 0, 0], [0, 1, 0]], 0, 0, opts);
  const { overlap } = compareMasks(a, b);
  assert.ok(overlap <= 0.5, `overlap ${overlap}`);
  assert.equal(overlapScore(overlap, opts), 0);
});

test('single cube head-on projects to area 1', () => {
  const area = maskArea(shadowMask([[0, 0, 0]], 0, 0, opts), opts);
  assert.ok(Math.abs(area - 1) < 0.02, `area ${area}`);
  // Seen corner-on (yaw 45) the front face spans sqrt(2) wide.
  const diag = maskArea(shadowMask([[0, 0, 0]], 45, 0, opts), opts);
  assert.ok(Math.abs(diag - Math.SQRT2) < 0.03, `area ${diag}`);
});

test('yaw 0 equals yaw 360 (and -360, 720)', () => {
  const base = shadowMask(L, 0, 20, opts);
  for (const yaw of [360, -360, 720]) {
    assert.deepEqual(shadowMask(L, yaw, 20, opts), base);
  }
  assert.equal(normalizeYaw(-30), 330);
  assert.equal(clampPitch(120), 90);
});

test('time factor: full inside grace, linear after, floored at the limit', () => {
  const { timing } = config;
  const easy = timing.easy; // grace 10, limit 90, min 0.5
  assert.equal(timeFactor(0, easy, timing.min_factor), 1);
  assert.equal(timeFactor(easy.grace, easy, timing.min_factor), 1);
  assert.equal(timeFactor((easy.grace + easy.limit) / 2, easy, timing.min_factor), 0.75);
  assert.equal(timeFactor(easy.limit, easy, timing.min_factor), timing.min_factor);
  assert.equal(timeFactor(10 * easy.limit, easy, timing.min_factor), timing.min_factor);
  for (const d of ['easy', 'medium', 'hard']) assert.ok(timing[d].grace < timing[d].limit);
});

test('round score combines match and speed', () => {
  const { timing, scoring } = config;
  assert.equal(roundScore(1, 5, 'easy', scoring, timing), 100);            // perfect and fast
  assert.equal(roundScore(1, 50, 'easy', scoring, timing), 75);            // perfect, half-way slow
  assert.equal(roundScore(1, 999, 'hard', scoring, timing), 50);           // perfect, very slow
  assert.equal(roundScore(0.74, 5, 'easy', scoring, timing), 50);          // half match, fast
  assert.equal(roundScore(0.74, 999, 'easy', scoring, timing), 25);
  assert.equal(roundScore(0.5, 1, 'easy', scoring, timing), 0);            // no match: speed can't help
  // Slower is never better.
  let prev = Infinity;
  for (let s = 0; s <= 200; s += 5) {
    const v = roundScore(0.9, s, 'medium', scoring, timing);
    assert.ok(v <= prev);
    prev = v;
  }
  // Target rotation locked quickly scores 100.
  const t = shadowMask(L, 37, -12, opts);
  assert.equal(roundScore(compareMasks(t, shadowMask(L, 37, -12, opts)).overlap, 3, 'hard', scoring, timing), 100);
});

test('daily score is the rounded average', () => {
  assert.equal(dailyScore([100, 71, 40]), 70);
  assert.equal(dailyScore([]), 0);
});

// Cross-check: the pool was filtered in Python; the browser's code must agree.
const poolFile = new URL('data/pool.json', root);
test('pool start rotations stay below the start-overlap limit in JS too', { skip: !existsSync(poolFile) }, () => {
  const pool = JSON.parse(readFileSync(poolFile, 'utf8'));
  for (const list of Object.values(pool.puzzles)) {
    for (const p of list) {
      const t = shadowMask(p.cubes, ...p.target, opts);
      const s = shadowMask(p.cubes, ...p.start, opts);
      const { overlap } = compareMasks(t, s);
      assert.ok(overlap <= config.rejection.start_overlap_max, `${p.id} start overlap ${overlap}`);
    }
  }
});
