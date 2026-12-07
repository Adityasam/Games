// Pure scoring for Odd One. No DOM: runs in the browser and in Node.

export const ROUND_MAX = 20;
export const GRACE_SECONDS = 3;   // free time before points start dropping
export const SECONDS_PER_POINT = 2;
export const WRONG_TAP_PENALTY = 5;

// max(0, 20 - floor(max(0, seconds - 3) / 2) - 5 * wrong_taps)
export function roundScore(seconds, wrongTaps) {
  const late = Math.floor(Math.max(0, seconds - GRACE_SECONDS) / SECONDS_PER_POINT);
  return Math.max(0, ROUND_MAX - late - WRONG_TAP_PENALTY * wrongTaps);
}

export function dailyScore(scores) {
  return scores.reduce((sum, s) => sum + s, 0);
}

// "4.2s"; whole minutes shown once past 99.9s (e.g. after a long absence).
export function formatSeconds(seconds) {
  return seconds < 100 ? `${seconds.toFixed(1)}s` : `${Math.floor(seconds / 60)}m`;
}
