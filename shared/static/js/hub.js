// Home page: today's score for each game, or "Play".
import { gameKey, loadDailyResult, loadJSON } from './storage.js';

for (const link of document.querySelectorAll('[data-game]')) {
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
  } else if (played >= Number(rounds)) {
    status.textContent = 'Done'; // finished before results were tracked here
    status.classList.add('done');
  } else if (started) {
    status.textContent = 'Resume';
  }
}
