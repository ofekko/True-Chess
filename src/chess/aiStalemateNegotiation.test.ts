import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeBoardMaterialForStalemate,
  shouldAiOfferStalemate,
  evaluateAiStalemateResponse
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

test('Confident AI disagrees with stalemate offer in balanced/active game', () => {
  const board = emptyBoard();
  board[7][4] = { type: 'king', color: 'w' };
  board[0][4] = { type: 'king', color: 'b' };
  board[6][3] = { type: 'queen', color: 'b' };
  board[7][0] = { type: 'rook', color: 'w' };
  const summary = analyzeBoardMaterialForStalemate(board);

  const offer = shouldAiOfferStalemate({
    aiSelfPlay: true,
    turnColor: 'w',
    moveHistoryLength: 28,
    halfmoveClock: 14,
    evalCp: -30,
    boardSummary: summary,
    lastDeclinedHalfmove: -1
  });
  assert.equal(offer.offer, true);

  // Black AI evaluates position at +115 cp -> disagrees!
  const decline = evaluateAiStalemateResponse({
    responderColor: 'b',
    evalCp: 115,
    boardSummary: summary,
    responderMaterialLead: 4
  });
  assert.equal(decline.accept, false);
  assert.match(decline.reason, /confident/i);

  // Cooldown prevents spamming offers right after decline
  const cooldown = shouldAiOfferStalemate({
    aiSelfPlay: true,
    turnColor: 'w',
    moveHistoryLength: 30,
    halfmoveClock: 16,
    evalCp: -25,
    boardSummary: summary,
    lastDeclinedHalfmove: 28
  });
  assert.equal(cooldown.offer, false);
});
