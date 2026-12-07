// Daily streaks, keyed by consecutive puzzle numbers.
import { gameKey, loadJSON, saveJSON } from './storage.js';

const EMPTY = { current: 0, best: 0, lastPuzzle: null };

function load(gameId) {
  return { ...EMPTY, ...loadJSON(gameKey(gameId, 'streak'), {}) };
}

// Streak as seen on puzzle `todayPuzzle`: still alive if the last completed
// puzzle was today's or yesterday's.
export function getStreak(gameId, todayPuzzle) {
  const s = load(gameId);
  const alive = s.lastPuzzle === todayPuzzle || s.lastPuzzle === todayPuzzle - 1;
  return { current: alive ? s.current : 0, best: s.best, lastPuzzle: s.lastPuzzle };
}

// Idempotent: completing the same puzzle twice does not grow the streak.
export function recordCompletion(gameId, puzzleNumber) {
  const s = load(gameId);
  if (s.lastPuzzle === puzzleNumber) return s;
  s.current = s.lastPuzzle === puzzleNumber - 1 ? s.current + 1 : 1;
  s.best = Math.max(s.best, s.current);
  s.lastPuzzle = puzzleNumber;
  saveJSON(gameKey(gameId, 'streak'), s);
  return s;
}
