// Pure rules for Hidden Word: no DOM. Tile colours come from the server; these helpers
// only check hard mode, colour the keyboard, score the day and build the share grid.

export const RANK = { absent: 1, present: 2, correct: 3 };
export const POINTS = [100, 90, 80, 65, 50, 35]; // solved in 1..6 guesses; a miss scores 0

const ordinal = (n) => ['1st', '2nd', '3rd', '4th', '5th', '6th', '7th'][n - 1] || `${n}th`;

// Hard mode: green letters stay in place and every found letter must be reused
// (as many times as it was found in one row).
export function hardModeError(guesses, results, guess) {
  for (let r = 0; r < guesses.length; r++) {
    const prev = guesses[r], res = results[r];
    for (let i = 0; i < prev.length; i++) {
      if (res[i] === 'correct' && guess[i] !== prev[i]) return `${ordinal(i + 1)} letter must be ${prev[i].toUpperCase()}`;
    }
    const need = {};
    for (let i = 0; i < prev.length; i++) if (res[i] !== 'absent') need[prev[i]] = (need[prev[i]] || 0) + 1;
    for (const [ch, n] of Object.entries(need)) {
      if (guess.split(ch).length - 1 < n) return `Guess must contain ${ch.toUpperCase()}`;
    }
  }
  return null;
}

// Best state seen for each letter: correct beats present beats absent.
export function keyStates(guesses, results) {
  const out = {};
  guesses.forEach((g, r) => [...g].forEach((ch, i) => {
    const s = results[r][i];
    if ((RANK[s] || 0) > (RANK[out[ch]] || 0)) out[ch] = s;
  }));
  return out;
}

export const dailyPoints = (won, guessCount, points = POINTS) => (won ? points[guessCount - 1] ?? 0 : 0);

export function shareGrid(results, contrast = false) {
  const sq = { correct: contrast ? '🟧' : '🟩', present: contrast ? '🟦' : '🟨', absent: '⬜' };
  return results.map((row) => row.map((s) => sq[s]).join('')).join('\n');
}

// Practice stats: played / wins / streak / best / distribution of winning rows.
export function recordPractice(stats, won, guessCount, turns = 6) {
  const s = { played: 0, wins: 0, streak: 0, maxStreak: 0, dist: Array(turns).fill(0), ...stats };
  s.dist = s.dist.slice();
  s.played++;
  if (won) {
    s.wins++;
    s.streak++;
    s.maxStreak = Math.max(s.maxStreak, s.streak);
    s.dist[guessCount - 1]++;
  } else {
    s.streak = 0;
  }
  return s;
}
