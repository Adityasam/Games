import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  angleFromPoint, angleError, clampAngle, dailyScore, layout, roundScore, formatDeg,
} from '../../games/eyeball/static/rules.js';

const config = JSON.parse(readFileSync(new URL('../../games/eyeball/config.json', import.meta.url), 'utf8'));
const close = (a, b) => Math.abs(a - b) < 1e-9;

test('pointer angle: counter-clockwise from the base, screen y down', () => {
  assert.ok(close(angleFromPoint(10, 0), 0));
  assert.ok(close(angleFromPoint(0, -10), 90));
  assert.ok(close(angleFromPoint(-10, 0), 180));
  assert.ok(close(angleFromPoint(10, -10), 45));
  assert.ok(close(angleFromPoint(-10, -10), 135));
});

test('below the base the arm sticks to the nearer end', () => {
  assert.equal(angleFromPoint(10, 5), 0);
  assert.equal(angleFromPoint(-10, 5), 180);
  assert.equal(clampAngle(-3), 0);
  assert.equal(clampAngle(181), 180);
});

test('score falls by points_per_degree per degree off', () => {
  const s = config.scoring;
  assert.equal(roundScore(0, s), 100);
  assert.equal(roundScore(1, s), 100 - s.points_per_degree);
  assert.equal(roundScore(5, s), 100 - 5 * s.points_per_degree);
  assert.equal(roundScore(90, s), 0);
  assert.equal(roundScore(angleError(47.5, 50), s), Math.round(100 - 2.5 * s.points_per_degree));
  let prev = Infinity;
  for (let e = 0; e <= 40; e += 0.5) { const v = roundScore(e, s); assert.ok(v <= prev); prev = v; }
});

test('daily score is the rounded average', () => {
  assert.equal(dailyScore([100, 80, 61]), 80);
  assert.equal(dailyScore([]), 0);
});

test('layout fits the arm at 90 and 180 degrees inside the canvas', () => {
  for (const [w, h] of [[328, 246], [520, 390], [260, 195]]) {
    const { vx, vy, arm, base } = layout(w, h);
    assert.ok(vx - arm >= 0 && vy - arm >= 0, `${w}x${h}`);
    assert.ok(vx + base <= w && vy <= h);
    assert.ok(base >= arm - 1e-9); // the flat arm is never the shorter one
  }
});

test('degree formatting', () => {
  assert.equal(formatDeg(47.25), '47.3°');
  assert.equal(formatDeg(50), '50°');
});
