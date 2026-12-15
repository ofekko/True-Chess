import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeMaterialSummary,
  formatMaterialAdvantageText,
  formatGameDuration,
  computeRevertPopCount
} from './gameHudState.ts';

function makeEmptyBoard() {
  return Array.from({ length: 8 }, () => Array.from({ length: 8 }, () => null as { type: string; color: string } | null));
}

test('computeMaterialSummary computes even starting material and non-zero advantage after captures/promotions', () => {
  const board = makeEmptyBoard();
  board[7][4] = { type: 'king', color: 'w' };
  board[0][4] = { type: 'king', color: 'b' };
  board[7][3] = { type: 'queen', color: 'w' };
  board[0][3] = { type: 'queen', color: 'b' };
  board[6][0] = { type: 'pawn', color: 'w' };
  board[1][0] = { type: 'pawn', color: 'b' };

  const even = computeMaterialSummary(board);
  assert.equal(even.advantageColor, 'even');
  assert.equal(even.advantagePoints, 0);
  assert.equal(formatMaterialAdvantageText(even), 'Material: Even');

  // Capture Black queen + pawn -> White leads by +10
  board[0][3] = null;
  board[1][0] = null;
  const whiteLead = computeMaterialSummary(board);
  assert.equal(whiteLead.advantageColor, 'w');
  assert.equal(whiteLead.advantagePoints, 10);
  assert.equal(formatMaterialAdvantageText(whiteLead), 'Material: White +10');

  // Black promotes two pawns to rooks (+10) and captures White queen (+9) -> Black leads by +9
  board[7][3] = null;
  board[2][0] = { type: 'rook', color: 'b' };
  board[2][1] = { type: 'rook', color: 'b' };
  const blackLead = computeMaterialSummary(board);
  assert.equal(blackLead.advantageColor, 'b');
  assert.equal(blackLead.advantagePoints, 9);
  assert.equal(formatMaterialAdvantageText(blackLead), 'Material: Black +9');
});

test('formatGameDuration formats seconds cleanly as MM:SS and H:MM:SS', () => {
  assert.equal(formatGameDuration(0), '00:00');
  assert.equal(formatGameDuration(-5), '00:00');
  assert.equal(formatGameDuration(9), '00:09');
  assert.equal(formatGameDuration(65), '01:05');
  assert.equal(formatGameDuration(3661), '1:01:01');
});

test('computeRevertPopCount pops full exchange in Player vs AI and single ply otherwise', () => {
  assert.equal(
    computeRevertPopCount({ moveHistory: [], playerColor: 'w', currentTurn: 'w', aiSelfPlay: false }),
    0
  );

  // Player (w) moved, AI (b) hasn't replied yet -> pop 1
  assert.equal(
    computeRevertPopCount({
      moveHistory: [{ move: { color: 'w' } }],
      playerColor: 'w',
      currentTurn: 'b',
      aiSelfPlay: false
    }),
    1
  );

  // Player (w) moved, AI (b) replied -> back to Player (w) turn -> pop 2 so player can replay their move
  assert.equal(
    computeRevertPopCount({
      moveHistory: [{ move: { color: 'w' } }, { move: { color: 'b' } }],
      playerColor: 'w',
      currentTurn: 'w',
      aiSelfPlay: false
    }),
    2
  );

  // AI vs AI self-play -> pop 1 half-move
  assert.equal(
    computeRevertPopCount({
      moveHistory: [{ move: { color: 'w' } }, { move: { color: 'b' } }],
      playerColor: 'w',
      currentTurn: 'w',
      aiSelfPlay: true
    }),
    1
  );
});
