import test from 'node:test';
import assert from 'node:assert/strict';
import { deriveCaptured, type CapturedMoveEntry } from './hudCaptured.ts';

test('deriveCaptured sorts q r b n p and computes materialDiff', () => {
  const history: CapturedMoveEntry[] = [
    { completed: true, move: { color: 'w', capture: true, capturedPiece: { type: 'pawn', color: 'b' } } },
    { completed: true, move: { color: 'b', capture: true, capturedPiece: { type: 'knight', color: 'w' } } },
    { completed: true, move: { color: 'w', capture: true, capturedPiece: { type: 'rook', color: 'b' } } },
    { completed: true, move: { color: 'w', capture: true, capturedPiece: { type: 'bishop', color: 'b' } } },
    { completed: true, move: { color: 'w', capture: false, capturedPiece: null } },
  ];
  const res = deriveCaptured(history);
  assert.deepEqual(res.byWhite, ['rook', 'bishop', 'pawn']);
  assert.deepEqual(res.byBlack, ['knight']);
  assert.equal(res.materialDiff, 9 - 3);
});

test('deriveCaptured handles promotion-capture, promoted victim, incomplete moves, undo, and reset', () => {
  const history: CapturedMoveEntry[] = [
    // Non-capture promotion adds nothing
    { completed: true, move: { color: 'w', capture: false, capturedPiece: null } },
    // Promotion-capture records the victim (rook)
    { completed: true, move: { color: 'w', capture: true, capturedPiece: { type: 'rook', color: 'b' } } },
    // Capturing a promoted queen records queen (not pawn)
    { completed: true, move: { color: 'b', capture: true, capturedPiece: { type: 'queen', color: 'w' } } },
    // Incomplete (mid-animation) move must be ignored
    { completed: false, move: { color: 'w', capture: true, capturedPiece: { type: 'queen', color: 'b' } } },
  ];
  const res = deriveCaptured(history);
  assert.deepEqual(res.byWhite, ['rook']);
  assert.deepEqual(res.byBlack, ['queen']);
  assert.equal(res.materialDiff, 5 - 9);

  // Undo (pop last two entries)
  const afterUndo = deriveCaptured(history.slice(0, 2));
  assert.deepEqual(afterUndo.byWhite, ['rook']);
  assert.deepEqual(afterUndo.byBlack, []);
  assert.equal(afterUndo.materialDiff, 5);

  // Reset (empty)
  assert.deepEqual(deriveCaptured([]), { byWhite: [], byBlack: [], materialDiff: 0 });
});
