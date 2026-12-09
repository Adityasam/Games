import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openRound } from '../../games/odd_one/static/seal.js';

// Same vector as SEAL_VECTOR in tests/test_odd_one.py (sealed by the Python side).
test('opens a round sealed by the server', () => {
  const blob = 'g15NucsnaFYEs14kKPxUAWyBTyRYlJ48MS4KnMgiDg==';
  const puzzle = { k: 3735928559, rounds: [{}, {}, { grid: 3, blob }] };
  assert.deepEqual(openRound(puzzle, 2), { oddIndex: 7, base: { x: 1 }, odd: { x: 2 } });
});

test('the wrong round index does not open', () => {
  const puzzle = { k: 3735928559, rounds: [{ blob: 'g15NucsnaFYEs14kKPxUAWyBTyRYlJ48MS4KnMgiDg==' }] };
  assert.throws(() => openRound(puzzle, 0));
});
