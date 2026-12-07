import { test } from 'node:test';
import assert from 'node:assert/strict';
import { roundScore, dailyScore, formatSeconds } from '../../games/odd_one/static/scoring.js';

test('full 20 points within the first 3 seconds', () => {
  for (const s of [0, 0.5, 1, 2.9, 3]) assert.equal(roundScore(s, 0), 20);
});

test('one point lost per full 2 seconds after 3', () => {
  assert.equal(roundScore(4.9, 0), 20); // floor(1.9 / 2) = 0
  assert.equal(roundScore(5, 0), 19);
  assert.equal(roundScore(6.99, 0), 19);
  assert.equal(roundScore(7, 0), 18);
  assert.equal(roundScore(13, 0), 15);
});

test('wrong taps cost 5 each', () => {
  assert.equal(roundScore(1, 1), 15);
  assert.equal(roundScore(1, 3), 5);
  assert.equal(roundScore(9, 2), 7); // 20 - 3 - 10
});

test('score floors at 0', () => {
  assert.equal(roundScore(1, 4), 0);
  assert.equal(roundScore(1, 9), 0);
  assert.equal(roundScore(43, 0), 0);  // 20 - 20
  assert.equal(roundScore(41, 0), 1);
  assert.equal(roundScore(600, 2), 0);
});

test('daily score is the sum of rounds', () => {
  assert.equal(dailyScore([20, 20, 20, 20, 20]), 100);
  assert.equal(dailyScore([18, 15, 0, 12, 7]), 52);
  assert.equal(dailyScore([]), 0);
});

test('time formatting', () => {
  assert.equal(formatSeconds(4.23), '4.2s');
  assert.equal(formatSeconds(125), '2m');
});
