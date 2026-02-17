import { MOVES, getCounterMoves } from './moves.js';
import { randomInt } from './rng.js';

function pickRandomMove(rng) {
  return MOVES[randomInt(rng, MOVES.length)];
}

function getMostFrequentMove(history) {
  if (history.length === 0) {
    return null;
  }

  const counters = new Map();
  for (const move of history) {
    counters.set(move, (counters.get(move) || 0) + 1);
  }

  return [...counters.entries()]
    .sort((entryA, entryB) => entryB[1] - entryA[1])[0][0];
}

export function chooseAdaptiveBotMove({
  playerHistory,
  historyWindow,
  counterProbability,
  rng,
}) {
  const recentHistory = playerHistory.slice(-historyWindow);
  const targetMove = recentHistory.at(-1) || getMostFrequentMove(recentHistory);

  if (!targetMove) {
    return pickRandomMove(rng);
  }

  const shouldCounter = rng.next() < counterProbability;

  if (!shouldCounter) {
    return pickRandomMove(rng);
  }

  const counters = getCounterMoves(targetMove);
  return counters[randomInt(rng, counters.length)];
}
