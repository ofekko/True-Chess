import test from 'node:test';
import assert from 'node:assert/strict';
import {
  boardToFen,
  buildSearchCommands,
  computeHalfmoveClock,
  DIFFICULTY_PRESETS,
  normalizeDifficultyId,
  parseUciMove,
  toUciMove,
  type BoardCell,
} from './stockfishProtocol';

function makeStartingBoard(): (BoardCell | null)[][] {
  const b: (BoardCell | null)[][] = Array.from({ length: 8 }, () => Array(8).fill(null));
  const backRow: BoardCell['type'][] = [
    'rook',
    'knight',
    'bishop',
    'queen',
    'king',
    'bishop',
    'knight',
    'rook',
  ];
  for (let c = 0; c < 8; c++) {
    b[0][c] = { type: backRow[c], color: 'b', hasMoved: false };
    b[1][c] = { type: 'pawn', color: 'b', hasMoved: false };
    b[6][c] = { type: 'pawn', color: 'w', hasMoved: false };
    b[7][c] = { type: backRow[c], color: 'w', hasMoved: false };
  }
  return b;
}

test('boardToFen encodes the initial chess position accurately', () => {
  const board = makeStartingBoard();
  const fen = boardToFen(board, 'w', 0, 1);
  assert.equal(fen, 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');
});

test('boardToFen updates castling rights when king or rook hasMoved is true', () => {
  const board = makeStartingBoard();
  // Move e2 -> e4 and mark white h1 rook moved
  board[4][4] = board[6][4];
  board[6][4] = null;
  if (board[7][7]) board[7][7].hasMoved = true;

  const fen = boardToFen(board, 'b', 0, 1);
  assert.equal(fen, 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b Qkq - 0 1');

  // If black king has moved, remove both black castling rights
  if (board[0][4]) board[0][4].hasMoved = true;
  const fen2 = boardToFen(board, 'w', 1, 2);
  assert.equal(fen2, 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR w Q - 1 2');
});

test('boardToFen outputs "-" castling when no castling rights remain', () => {
  const board: (BoardCell | null)[][] = Array.from({ length: 8 }, () => Array(8).fill(null));
  board[0][4] = { type: 'king', color: 'b', hasMoved: true };
  board[7][4] = { type: 'king', color: 'w', hasMoved: true };
  assert.equal(boardToFen(board, 'w', 4, 12), '4k3/8/8/8/8/8/8/4K3 w - - 4 12');
});

test('parseUciMove parses standard moves, castling, and promotions', () => {
  assert.deepEqual(parseUciMove('e2e4'), { fromR: 6, fromC: 4, toR: 4, toC: 4 });
  assert.deepEqual(parseUciMove('e1g1'), { fromR: 7, fromC: 4, toR: 7, toC: 6 });
  assert.deepEqual(parseUciMove('a7a8n'), {
    fromR: 1,
    fromC: 0,
    toR: 0,
    toC: 0,
    promotion: 'knight',
  });
  assert.deepEqual(parseUciMove('h2h1q'), {
    fromR: 6,
    fromC: 7,
    toR: 7,
    toC: 7,
    promotion: 'queen',
  });
  assert.equal(parseUciMove('(none)'), null);
  assert.equal(parseUciMove('invalid'), null);
});

test('toUciMove roundtrips with parseUciMove', () => {
  const uci = toUciMove(6, 4, 4, 4);
  assert.equal(uci, 'e2e4');
  assert.deepEqual(parseUciMove(uci), { fromR: 6, fromC: 4, toR: 4, toC: 4 });

  const promoUci = toUciMove(1, 3, 0, 3, 'rook');
  assert.equal(promoUci, 'd7d8r');
  assert.deepEqual(parseUciMove(promoUci), {
    fromR: 1,
    fromC: 3,
    toR: 0,
    toC: 3,
    promotion: 'rook',
  });
});

test('computeHalfmoveClock resets on pawn moves and captures', () => {
  assert.equal(computeHalfmoveClock([]), 0);
  assert.equal(
    computeHalfmoveClock([
      { move: { pieceType: 'pawn', capture: false } },
      { move: { pieceType: 'knight', capture: false } },
      { move: { pieceType: 'bishop', capture: false } },
    ]),
    2
  );
  assert.equal(
    computeHalfmoveClock([
      { move: { pieceType: 'knight', capture: false } },
      { move: { pieceType: 'queen', capture: true } },
      { move: { pieceType: 'rook', capture: false } },
    ]),
    1
  );
});

test('buildSearchCommands generates valid UCI commands per difficulty preset', () => {
  const fen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
  const noviceCmds = buildSearchCommands(fen, 'novice');
  assert.ok(noviceCmds.includes(`setoption name Skill Level value ${DIFFICULTY_PRESETS.novice.skillLevel}`));
  assert.ok(noviceCmds.includes('setoption name UCI_LimitStrength value true'));
  assert.ok(noviceCmds.includes(`position fen ${fen}`));
  assert.ok(noviceCmds.some((c) => c.startsWith('go depth 5 movetime ')));

  const gmCmds = buildSearchCommands(fen, 'grandmaster');
  assert.ok(gmCmds.includes('setoption name Skill Level value 20'));
  assert.ok(gmCmds.includes('setoption name UCI_LimitStrength value false'));
  assert.ok(gmCmds.some((c) => c === `go movetime ${DIFFICULTY_PRESETS.grandmaster.movetimeMs}`));

  assert.equal(normalizeDifficultyId('unknown'), 'club');
  assert.equal(normalizeDifficultyId('master'), 'master');
});
