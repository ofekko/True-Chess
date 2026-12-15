import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeBoardMaterialForStalemate,
  shouldAiOfferStalemate,
  evaluateAiStalemateResponse,
  isRepetitionShuffle,
  drawEvalBandCp
} from './aiStalemateNegotiation.ts';

function emptyBoard() {
  return Array.from({ length: 8 }, () =>
    Array.from({ length: 8 }, () => null as { type: string; color: 'w' | 'b' } | null)
  );
}

test('analyzeBoardMaterialForStalemate detects two kings only and insufficient material', () => {
  const board = emptyBoard();
  board[7][4] = { type: 'king', color: 'w' };
  board[0][4] = { type: 'king', color: 'b' };

  const twoKings = analyzeBoardMaterialForStalemate(board);
  assert.equal(twoKings.isTwoKingsOnly, true);
  assert.equal(twoKings.isInsufficientMaterial, true);
  assert.equal(twoKings.totalPieces, 2);

  // Add a white knight -> still insufficient material, not two kings only
  board[5][4] = { type: 'knight', color: 'w' };
  const kPlusN = analyzeBoardMaterialForStalemate(board);
  assert.equal(kPlusN.isTwoKingsOnly, false);
  assert.equal(kPlusN.isInsufficientMaterial, true);

  // Add a black pawn -> sufficient material
  board[3][3] = { type: 'pawn', color: 'b' };
  const sufficient = analyzeBoardMaterialForStalemate(board);
  assert.equal(sufficient.isInsufficientMaterial, false);
});

test('AI offers stalemate in AI vs AI when only 2 kings remain and opponent agrees', () => {
  const board = emptyBoard();
  board[7][4] = { type: 'king', color: 'w' };
  board[0][4] = { type: 'king', color: 'b' };
  const summary = analyzeBoardMaterialForStalemate(board);

  const offer = shouldAiOfferStalemate({
    aiSelfPlay: true,
    turnColor: 'w',
    moveHistoryLength: 10,
    halfmoveClock: 4,
    evalCp: 0,
    boardSummary: summary,
    lastDeclinedHalfmove: -1
  });
  assert.equal(offer.offer, true);

  const response = evaluateAiStalemateResponse({
    responderColor: 'b',
    evalCp: 0,
    boardSummary: summary,
    responderMaterialLead: 0
  });
  assert.equal(response.accept, true);
});

type Cell = { type: string; color: 'w' | 'b' };
function summaryOf(pieces: Array<[number, number, string, 'w' | 'b']>) {
  const board = emptyBoard();
  board[7][4] = { type: 'king', color: 'w' };
  board[0][4] = { type: 'king', color: 'b' };
  for (const [r, c, type, color] of pieces) board[r][c] = { type, color } as Cell;
  return analyzeBoardMaterialForStalemate(board);
}

const middlegame = summaryOf([
  [7, 0, 'rook', 'w'], [7, 7, 'rook', 'w'], [7, 3, 'queen', 'w'], [7, 2, 'bishop', 'w'], [7, 6, 'knight', 'w'],
  [6, 0, 'pawn', 'w'], [6, 1, 'pawn', 'w'], [6, 5, 'pawn', 'w'], [6, 6, 'pawn', 'w'],
  [0, 0, 'rook', 'b'], [0, 7, 'rook', 'b'], [0, 3, 'queen', 'b'], [0, 2, 'bishop', 'b'], [0, 6, 'knight', 'b'],
  [1, 0, 'pawn', 'b'], [1, 1, 'pawn', 'b'], [1, 5, 'pawn', 'b'], [1, 6, 'pawn', 'b']
]);
const rookEnding = summaryOf([
  [7, 0, 'rook', 'w'], [6, 6, 'pawn', 'w'],
  [0, 0, 'rook', 'b']
]);

function offerCtx(over: Partial<Parameters<typeof shouldAiOfferStalemate>[0]>) {
  return {
    aiSelfPlay: true,
    turnColor: 'w' as const,
    moveHistoryLength: 50,
    halfmoveClock: 0,
    evalCp: 0,
    boardSummary: middlegame,
    lastDeclinedHalfmove: -10,
    ...over
  };
}

test('Equal middlegame never produces an offer, even with eval 0 and a long game', () => {
  assert.equal(shouldAiOfferStalemate(offerCtx({})).offer, false);
  assert.equal(shouldAiOfferStalemate(offerCtx({ moveHistoryLength: 120, halfmoveClock: 12 })).offer, false);
  assert.equal(shouldAiOfferStalemate(offerCtx({ evalCp: 10, halfmoveClock: 20 })).offer, false);
});

test('Clearly better side (eval outside the +-30 cp band) never offers', () => {
  const noProgress = { halfmoveClock: 40, boardSummary: rookEnding };
  assert.equal(shouldAiOfferStalemate(offerCtx({ ...noProgress, evalCp: 80 })).offer, false);
  assert.equal(shouldAiOfferStalemate(offerCtx({ ...noProgress, evalCp: -80 })).offer, false);
  assert.equal(shouldAiOfferStalemate(offerCtx({ ...noProgress, evalCp: 31 })).offer, false);
  assert.equal(shouldAiOfferStalemate(offerCtx({ ...noProgress, evalCp: 0, mateIn: 5 })).offer, false);
  assert.equal(shouldAiOfferStalemate(offerCtx({ ...noProgress, evalCp: 0, aiSelfPlay: false })).offer, false);
  assert.equal(shouldAiOfferStalemate(offerCtx({ ...noProgress, evalCp: undefined })).offer, false);
});

test('Dead-drawn / level low-material endgame at ~0 offers; a clear plus does not', () => {
  const kn = summaryOf([[5, 4, 'knight', 'w']]);
  assert.equal(shouldAiOfferStalemate(offerCtx({ boardSummary: kn, evalCp: 0 })).offer, true);
  assert.equal(shouldAiOfferStalemate(offerCtx({ boardSummary: kn, evalCp: 150 })).offer, false);

  const level = shouldAiOfferStalemate(offerCtx({ boardSummary: rookEnding, evalCp: 20, halfmoveClock: 10 }));
  assert.equal(level.offer, true);
  assert.match(level.reason ?? '', /low-material/);
  // not enough quiet moves yet
  assert.equal(shouldAiOfferStalemate(offerCtx({ boardSummary: rookEnding, evalCp: 0, halfmoveClock: 4 })).offer, false);
  // material not level (R+P vs R is +1; add a second pawn -> +2)
  const up2 = summaryOf([[7, 0, 'rook', 'w'], [6, 6, 'pawn', 'w'], [6, 5, 'pawn', 'w'], [0, 0, 'rook', 'b']]);
  assert.equal(shouldAiOfferStalemate(offerCtx({ boardSummary: up2, evalCp: 0, halfmoveClock: 12 })).offer, false);
});

test('Long no-progress run or repetition shuffle at ~0 is allowed; other evals are not', () => {
  const longRun = shouldAiOfferStalemate(offerCtx({ halfmoveClock: 30, evalCp: -25 }));
  assert.equal(longRun.offer, true);
  assert.match(longRun.reason ?? '', /no progress/);
  assert.equal(shouldAiOfferStalemate(offerCtx({ halfmoveClock: 29, evalCp: 0 })).offer, false);

  const shuffle = shouldAiOfferStalemate(offerCtx({ isRepetitionShuffle: true, halfmoveClock: 8, evalCp: 5 }));
  assert.equal(shuffle.offer, true);
  assert.match(shuffle.reason ?? '', /repeating/);
  assert.equal(shouldAiOfferStalemate(offerCtx({ isRepetitionShuffle: true, evalCp: 60 })).offer, false);
  assert.equal(shouldAiOfferStalemate(offerCtx({ isRepetitionShuffle: true, moveHistoryLength: 12 })).offer, false);
});

test('A declined offer cools down for 20 plies', () => {
  const base = { halfmoveClock: 34, evalCp: 0 };
  assert.equal(shouldAiOfferStalemate(offerCtx({ ...base, moveHistoryLength: 50, lastDeclinedHalfmove: 40 })).offer, false);
  assert.equal(shouldAiOfferStalemate(offerCtx({ ...base, moveHistoryLength: 60, lastDeclinedHalfmove: 40 })).offer, true);
});

test('isRepetitionShuffle detects a quiet back-and-forth loop only', () => {
  const mv = (fromR: number, fromC: number, toR: number, toC: number, extra = {}) => ({ fromR, fromC, toR, toC, ...extra });
  const loop = [
    mv(7, 0, 7, 1), mv(0, 0, 0, 1), mv(7, 1, 7, 0), mv(0, 1, 0, 0),
    mv(7, 0, 7, 1), mv(0, 0, 0, 1), mv(7, 1, 7, 0), mv(0, 1, 0, 0)
  ];
  assert.equal(isRepetitionShuffle(loop), true);
  assert.equal(isRepetitionShuffle(loop.slice(2)), false, 'fewer than 8 plies');
  assert.equal(isRepetitionShuffle([...loop.slice(0, 7), mv(0, 1, 0, 2)]), false);
  assert.equal(isRepetitionShuffle(loop.map((m, i) => (i === 3 ? { ...m, capture: true } : m))), false);
  assert.equal(isRepetitionShuffle(loop.map((m, i) => (i === 5 ? { ...m, pieceType: 'pawn' } : m))), false);
});

test('Receiver judges from its own side: refuses when better / mating / up material / unsure', () => {
  const decide = (over: Partial<Parameters<typeof evaluateAiStalemateResponse>[0]>) =>
    evaluateAiStalemateResponse({
      responderColor: 'b',
      evalCp: 0,
      boardSummary: rookEnding,
      responderMaterialLead: 0,
      ...over
    });
  assert.equal(decide({ evalCp: 0 }).accept, true);
  assert.equal(decide({ evalCp: 30 }).accept, true);
  assert.equal(decide({ evalCp: -120 }).accept, true, 'worse side happily takes the draw');
  const better = decide({ evalCp: 45 });
  assert.equal(better.accept, false);
  assert.match(better.reason, /confident/i);
  assert.equal(decide({ evalCp: 31 }).accept, false);
  assert.equal(decide({ evalCp: 0, mateIn: 4 }).accept, false);
  assert.equal(decide({ evalCp: 0, responderMaterialLead: 3 }).accept, false);
  assert.equal(decide({ evalCp: undefined }).accept, false);
  // dead draws are always accepted
  assert.equal(decide({ evalCp: 200, boardSummary: summaryOf([[5, 4, 'knight', 'w']]) }).accept, true);
  assert.equal(decide({ evalCp: 100, boardSummary: middlegame, responderMaterialLead: 0 }).accept, false);
});

test('Draw judgement follows each side\'s own level (band: novice 40, club 30, master 30, GM 25)', () => {
  assert.equal(drawEvalBandCp('novice'), 40);
  assert.equal(drawEvalBandCp('club'), 30);
  assert.equal(drawEvalBandCp('grandmaster'), 25);
  assert.equal(drawEvalBandCp(undefined), 30);
  const ctx = { boardSummary: rookEnding, halfmoveClock: 12, evalCp: 35 };
  assert.equal(shouldAiOfferStalemate(offerCtx({ ...ctx, difficulty: 'novice' })).offer, true);
  assert.equal(shouldAiOfferStalemate(offerCtx({ ...ctx, difficulty: 'club' })).offer, false);
  assert.equal(shouldAiOfferStalemate(offerCtx({ ...ctx, evalCp: 28, difficulty: 'grandmaster' })).offer, false);
  assert.equal(shouldAiOfferStalemate(offerCtx({ ...ctx, evalCp: 25, difficulty: 'grandmaster' })).offer, true);

  const respond = (evalCp: number, difficulty: 'novice' | 'grandmaster') =>
    evaluateAiStalemateResponse({ responderColor: 'b', evalCp, boardSummary: rookEnding, responderMaterialLead: 0, difficulty });
  assert.equal(respond(35, 'novice').accept, true);
  assert.equal(respond(35, 'grandmaster').accept, false);
});
