import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildMoveLogRows,
  formatStandardAlgebraicNotation,
  toAlgebraicSquare
} from './moveNotation.ts';

test('toAlgebraicSquare converts board (r, c) into standard files & ranks', () => {
  assert.equal(toAlgebraicSquare(7, 4), 'e1');
  assert.equal(toAlgebraicSquare(4, 4), 'e4');
  assert.equal(toAlgebraicSquare(0, 0), 'a8');
  assert.equal(toAlgebraicSquare(0, 7), 'h8');
});

test('formatStandardAlgebraicNotation formats pawn advances, captures, and promotions', () => {
  assert.equal(
    formatStandardAlgebraicNotation({
      pieceType: 'pawn',
      fromR: 6,
      fromC: 4,
      toR: 4,
      toC: 4
    }),
    'e4'
  );

  assert.equal(
    formatStandardAlgebraicNotation({
      pieceType: 'pawn',
      fromR: 4,
      fromC: 4,
      toR: 3,
      toC: 3,
      capture: true
    }),
    'exd5'
  );

  assert.equal(
    formatStandardAlgebraicNotation({
      pieceType: 'pawn',
      fromR: 1,
      fromC: 4,
      toR: 0,
      toC: 3,
      capture: true,
      promotion: 'knight',
      inCheck: true
    }),
    'exd8=N+'
  );

  assert.equal(
    formatStandardAlgebraicNotation({
      pieceType: 'pawn',
      fromR: 1,
      fromC: 0,
      toR: 0,
      toC: 0,
      promotion: 'queen',
      isCheckmate: true
    }),
    'a8=Q#'
  );
});

test('formatStandardAlgebraicNotation formats castling, captures, check/mate, and disambiguation', () => {
  assert.equal(
    formatStandardAlgebraicNotation({
      pieceType: 'king',
      fromR: 7,
      fromC: 4,
      toR: 7,
      toC: 6,
      isCastling: true
    }),
    'O-O'
  );

  assert.equal(
    formatStandardAlgebraicNotation({
      pieceType: 'king',
      fromR: 0,
      fromC: 4,
      toR: 0,
      toC: 2,
      isCastling: true,
      inCheck: true
    }),
    'O-O-O+'
  );

  assert.equal(
    formatStandardAlgebraicNotation({
      pieceType: 'bishop',
      fromR: 4,
      fromC: 2,
      toR: 1,
      toC: 5,
      capture: true,
      inCheck: true
    }),
    'Bxf7+'
  );

  // File disambiguation (Ra1 & Rf1 both reaching e1 -> Rae1)
  assert.equal(
    formatStandardAlgebraicNotation({
      pieceType: 'rook',
      fromR: 7,
      fromC: 0,
      toR: 7,
      toC: 4,
      disambiguationCandidates: [{ r: 7, c: 5 }]
    }),
    'Rae1'
  );

  // Rank disambiguation (Ra1 & Ra8 both reaching a4 -> R1a4)
  assert.equal(
    formatStandardAlgebraicNotation({
      pieceType: 'rook',
      fromR: 7,
      fromC: 0,
      toR: 4,
      toC: 0,
      disambiguationCandidates: [{ r: 0, c: 0 }]
    }),
    'R1a4'
  );

  // Full square disambiguation (three queens at h4, h1, e1 -> Qh4e1#)
  assert.equal(
    formatStandardAlgebraicNotation({
      pieceType: 'queen',
      fromR: 4,
      fromC: 7,
      toR: 7,
      toC: 4,
      disambiguationCandidates: [
        { r: 7, c: 7 },
        { r: 4, c: 4 }
      ],
      isCheckmate: true
    }),
    'Qh4e1#'
  );
});

test('buildMoveLogRows excludes incomplete moves and pairs White & Black plies cleanly', () => {
  const rows = buildMoveLogRows([
    { completed: true, move: { color: 'w', san: 'e4' } },
    { completed: true, move: { color: 'b', san: 'd5' } },
    { completed: true, move: { color: 'w', san: 'exd5' } },
    { completed: false, move: { color: 'b', san: '' } }
  ]);

  assert.deepEqual(rows, [
    { moveNumber: 1, white: 'e4', black: 'd5', latestSide: null },
    { moveNumber: 2, white: 'exd5', black: null, latestSide: 'w' }
  ]);
});
