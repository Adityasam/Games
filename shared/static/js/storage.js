// Namespaced localStorage helpers shared by all daily games.
const PREFIX = 'dailygames';

export const gameKey = (gameId, name) => `${PREFIX}:${gameId}:${name}`;

export function loadJSON(key, fallback = null) {
  try {
    const raw = localStorage.getItem(key);
    return raw == null ? fallback : JSON.parse(raw);
  } catch {
    return fallback;
  }
}

export function saveJSON(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

// Progress for today's puzzle. Anything stored for an older puzzle is replaced.
export function loadDailyProgress(gameId, puzzleNumber, fresh) {
  const saved = loadJSON(gameKey(gameId, 'progress'));
  if (saved && saved.puzzle === puzzleNumber) return saved;
  const progress = { ...fresh, puzzle: puzzleNumber };
  saveDailyProgress(gameId, progress);
  return progress;
}

export function saveDailyProgress(gameId, progress) {
  return saveJSON(gameKey(gameId, 'progress'), progress);
}

// Final score of the latest finished daily puzzle, read by the home page.
export function saveDailyResult(gameId, puzzleNumber, score, max) {
  return saveJSON(gameKey(gameId, 'result'), { puzzle: puzzleNumber, score, max });
}

export function loadDailyResult(gameId) {
  return loadJSON(gameKey(gameId, 'result'));
}
