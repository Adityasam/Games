// Fills the shared results card (shared/templates/shared/results.html).
import { msUntilNextUtcDay, formatCountdown } from './daily.js';
import { getStreak } from './streak.js';
import { shareResult } from './share.js';

const $ = (id) => document.getElementById(id);
let countdownTimer = null;

export function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

// rows: one array of cells per round. A string cell becomes a span classed by
// position (r-name first, r-score last, r-mid between); a Node is used as is.
export function renderResults({ gameId, puzzle, title, score, rows }) {
  $('res-title').textContent = title;
  $('res-score').textContent = score;
  $('res-rounds').replaceChildren(...rows.map((cells) => {
    const li = el('li');
    cells.forEach((cell, i) => {
      if (typeof cell !== 'string') { li.append(cell); return; }
      const cls = i === 0 ? 'r-name' : i === cells.length - 1 ? 'r-score' : 'r-mid';
      li.append(el('span', cls, cell));
    });
    return li;
  }));
  const streak = getStreak(gameId, puzzle);
  $('res-streak').textContent = streak.current;
  $('res-best').textContent = streak.best;
  $('share-status').textContent = '';
  startCountdown();
}

export function startCountdown() {
  clearInterval(countdownTimer);
  const line = $('next-line');
  const tick = () => {
    const ms = msUntilNextUtcDay();
    if (ms <= 0) {
      clearInterval(countdownTimer);
      line.textContent = 'A new puzzle is ready. Refresh to play!';
      return;
    }
    $('countdown').textContent = formatCountdown(ms);
  };
  tick();
  countdownTimer = setInterval(tick, 1000);
}

// Wires the Share button; getPayload() returns { title, text, url }.
export function bindShareButton(getPayload) {
  $('share-btn').addEventListener('click', async () => {
    const outcome = await shareResult(getPayload());
    $('share-status').textContent = {
      copied: 'Copied to clipboard!',
      shared: 'Shared!',
      cancelled: '',
      failed: "Couldn't copy. Try again?",
    }[outcome];
  });
}

export const scoreEmoji = (fraction) =>
  (fraction >= 0.95 ? '🟩' : fraction >= 0.8 ? '🟨' : fraction >= 0.6 ? '🟧' : '🟥');
