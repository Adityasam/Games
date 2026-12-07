import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  polygonArea, cutPolygon, nearestPerfectCut, roundScore, dailyScore, formatSplit,
} from '../../games/cut_in_half/static/geometry.js';

const close = (actual, expected, eps = 1e-9) =>
  assert.ok(Math.abs(actual - expected) < eps, `${actual} != ${expected}`);

const square = [[0, 0], [2, 0], [2, 2], [0, 2]];

// U shape: 3x3 block with a 1x2 notch cut from the top middle. Area 7.
const U = [[0, 0], [3, 0], [3, 3], [2, 3], [2, 1], [1, 1], [1, 3], [0, 3]];

test('square cut in half, any angle through the centre', () => {
  for (const [a, b] of [
    [[1, -5], [1, 5]],       // vertical
    [[-1, 1], [5, 1]],       // horizontal
    [[0, 0], [2, 2]],        // diagonal
    [[0.3, -1], [1.7, 3]],   // skewed
  ]) {
    const r = cutPolygon(square, a, b);
    assert.ok(r.hit);
    close(r.leftArea, 2);
    close(r.rightArea, 2);
    close(r.leftPercent, 50);
    close(roundScore(r.leftPercent), 100);
  }
});

test('square off-centre cut', () => {
  const r = cutPolygon(square, [0.5, -1], [0.5, 3]); // x = 0.5
  assert.ok(r.hit);
  close(r.leftArea + r.rightArea, 4);
  close(Math.min(r.leftArea, r.rightArea), 1);
});

test('concave shape: a cut making three pieces sums area per side', () => {
  // y = 2 crosses both arms of the U: base + two arm stubs below, two arm tips above.
  const r = cutPolygon(U, [-1, 2], [4, 2]);
  assert.ok(r.hit);
  close(polygonArea(U), 7);
  const above = Math.min(r.leftArea, r.rightArea);
  const below = Math.max(r.leftArea, r.rightArea);
  close(above, 2); // two 1x1 tips
  close(below, 5); // 3x1 base + two 1x1 stubs
  close(r.leftArea + r.rightArea, r.totalArea);
});

test('concave shape: nearest perfect cut splits 50/50', () => {
  const p = nearestPerfectCut(U, [-1, 2], [4, 2]);
  close(cutPolygon(U, p.a, p.b).leftPercent, 50, 1e-6);
  close(p.a[1], p.b[1]); // still horizontal
});

test('line that misses the shape is not a cut', () => {
  for (const [a, b] of [
    [[5, 0], [5, 1]],     // right of the square
    [[-3, -1], [3, -1]],  // below it
    [[1, 1], [1, 1]],     // zero-length drag
  ]) {
    const r = cutPolygon(square, a, b);
    assert.equal(r.hit, false);
  }
});

test('line through a single vertex only grazes', () => {
  assert.equal(cutPolygon(square, [-1, 1], [1, -1]).hit, false); // touches (0,0)
});

test('scoring', () => {
  close(roundScore(48.7), 93.5);
  close(roundScore(51.3), 93.5);
  assert.equal(roundScore(20), 0);
  assert.equal(dailyScore([93.5, 80, 71.2]), 82);
  assert.deepEqual(formatSplit(48.66), ['48.7', '51.3']);
  assert.deepEqual(formatSplit(50), ['50.0', '50.0']);
});
