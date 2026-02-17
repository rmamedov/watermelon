export const MOVES = Object.freeze([
  'WATERMELON',
  'SCISSORS',
  'LEAF',
  'SPOON',
  'FORK',
]);

const WIN_MATRIX = Object.freeze({
  WATERMELON: new Set(['SCISSORS', 'FORK']),
  SCISSORS: new Set(['LEAF', 'SPOON']),
  LEAF: new Set(['SPOON', 'WATERMELON']),
  SPOON: new Set(['FORK', 'WATERMELON']),
  FORK: new Set(['LEAF', 'SCISSORS']),
});

function assertMove(move) {
  if (!WIN_MATRIX[move]) {
    throw new Error(`Unknown move: ${move}`);
  }
}

export function getWinningTargets(move) {
  assertMove(move);
  return [...WIN_MATRIX[move]];
}

export function getCounterMoves(move) {
  assertMove(move);
  return MOVES.filter((candidate) => WIN_MATRIX[candidate].has(move));
}

export function resolveRound(moveA, moveB) {
  assertMove(moveA);
  assertMove(moveB);

  if (moveA === moveB) {
    return {
      winner: 'draw',
      reason: `${moveA} equals ${moveB}`,
    };
  }

  if (WIN_MATRIX[moveA].has(moveB)) {
    return {
      winner: 'A',
      reason: `${moveA} beats ${moveB}`,
    };
  }

  return {
    winner: 'B',
    reason: `${moveB} beats ${moveA}`,
  };
}
