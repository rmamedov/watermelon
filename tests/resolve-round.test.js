import test from 'node:test';
import assert from 'node:assert/strict';
import { MOVES, resolveRound } from '../backend/domain/moves.js';

const EXPECTED_WINNERS = {
  WATERMELON: new Set(['SCISSORS', 'FORK']),
  SCISSORS: new Set(['LEAF', 'SPOON']),
  LEAF: new Set(['SPOON', 'WATERMELON']),
  SPOON: new Set(['FORK', 'WATERMELON']),
  FORK: new Set(['LEAF', 'SCISSORS']),
};

test('resolveRound returns deterministic outcomes for all 25 combinations', () => {
  for (const moveA of MOVES) {
    for (const moveB of MOVES) {
      const result = resolveRound(moveA, moveB);

      if (moveA === moveB) {
        assert.equal(result.winner, 'draw', `${moveA} vs ${moveB} must be draw`);
        assert.match(result.reason, /equals/);
        continue;
      }

      if (EXPECTED_WINNERS[moveA].has(moveB)) {
        assert.equal(result.winner, 'A', `${moveA} must beat ${moveB}`);
        assert.equal(result.reason, `${moveA} beats ${moveB}`);
      } else {
        assert.equal(result.winner, 'B', `${moveB} must beat ${moveA}`);
        assert.equal(result.reason, `${moveB} beats ${moveA}`);
      }
    }
  }
});
