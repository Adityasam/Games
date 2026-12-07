import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  hardModeError, keyStates, dailyPoints, shareGrid, recordPractice, POINTS,
} from '../../games/hidden_word/static/rules.js';

const C = 'correct', P = 'present', A = 'absent';

test('hard mode keeps greens in place and reuses found letters', () => {
  const guesses = ['crane'], results = [[C, A, P, A, A]];
  assert.equal(hardModeError(guesses, results, 'cabin'), null);
  assert.equal(hardModeError(guesses, results, 'black'), '1st letter must be C');
  assert.equal(hardModeError(guesses, results, 'chess'), 'Guess must contain A');
  // A letter found twice in one row must appear twice.
  assert.equal(hardModeError(['geese'], [[A, P, A, A, P]], 'eerie'), null);
  assert.equal(hardModeError(['geese'], [[A, P, A, A, P]], 'elbow'), 'Guess must contain E');
});

test('keyboard shows the best state per letter', () => {
  const s = keyStates(['crane', 'cabin'], [[A, A, P, A, A], [A, C, A, A, A]]);
  assert.equal(s.a, C);
  assert.equal(s.c, A);
  assert.equal(s.r, A);
});

test('daily points fall with each guess; a miss scores 0', () => {
  assert.deepEqual([1, 2, 3, 4, 5, 6].map((n) => dailyPoints(true, n)), POINTS);
  assert.equal(dailyPoints(false, 6), 0);
  for (let i = 1; i < POINTS.length; i++) assert.ok(POINTS[i] < POINTS[i - 1]);
});

test('share grid', () => {
  assert.equal(shareGrid([[C, P, A, A, C]]), '🟩🟨⬜⬜🟩');
  assert.equal(shareGrid([[C, P, A, A, C]], true), '🟧🟦⬜⬜🟧');
});

test('practice stats', () => {
  let s = recordPractice({}, true, 3);
  s = recordPractice(s, true, 3);
  assert.deepEqual([s.played, s.wins, s.streak, s.maxStreak, s.dist[2]], [2, 2, 2, 2, 2]);
  s = recordPractice(s, false, 6);
  assert.deepEqual([s.played, s.wins, s.streak, s.maxStreak], [3, 2, 0, 2]);
});
