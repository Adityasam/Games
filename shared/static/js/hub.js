// Home page: today's score for each game (or "Play"), today's progress ring and card tilt.
import { gameKey, loadDailyResult, loadJSON } from './storage.js';

const cards = [...document.querySelectorAll('[data-game]')];
let done = 0;

for (const link of cards) {
  const { game, puzzle, rounds, max } = link.dataset;
  const today = Number(puzzle);
  const status = link.querySelector('.hub-status');
  const result = loadDailyResult(game);
  const progress = loadJSON(gameKey(game, 'progress'));
  const mine = progress?.puzzle === today ? progress : null;
  // Round-based games store rounds; Hidden Word stores the guesses of its single word.
  const played = mine?.rounds?.length ?? 0;
  const started = played > 0 || mine?.guesses?.length > 0;

  if (result?.puzzle === today) {
    status.textContent = `${result.score}/${result.max ?? max}`;
    status.classList.add('done');
    done++;
  } else if (played >= Number(rounds)) {
    status.textContent = 'Done'; // finished before results were tracked here
    status.classList.add('done');
    done++;
  } else if (started) {
    status.textContent = 'Resume';
  }
}

// Progress ring fills in after the entrance animation.
const ring = document.getElementById('hub-ring');
document.getElementById('ring-count').textContent = `${done}/${cards.length}`;
ring.setAttribute('aria-label', `${done} of ${cards.length} games finished today`);
requestAnimationFrame(() => setTimeout(() => ring.style.setProperty('--p', String((done / cards.length) * 100)), 250));

document.getElementById('hub-date').textContent = new Date().toLocaleDateString(undefined, {
  weekday: 'long', month: 'long', day: 'numeric',
});

// Gentle 3D tilt and a spotlight that follow the pointer (mouse and pen only).
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
for (const card of cards) {
  card.addEventListener('pointermove', (e) => {
    if (calm || e.pointerType === 'touch') return;
    const r = card.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
    card.style.setProperty('--mx', `${x * 100}%`);
    card.style.setProperty('--my', `${y * 100}%`);
    card.style.setProperty('--tx', `${(x - 0.5) * 8}deg`);
    card.style.setProperty('--ty', `${(0.5 - y) * 8}deg`);
  });
  card.addEventListener('pointerleave', () => {
    card.style.setProperty('--tx', '0deg');
    card.style.setProperty('--ty', '0deg');
  });
}
