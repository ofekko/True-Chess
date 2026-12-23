import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseCapturedTrayText,
  parseMaterialAdvantage,
  parseMoveCountBadge,
  resolveBottomSide,
  resolvePlayerStripLabels,
} from './hudStrips.ts';

test('parseCapturedTrayText parses standard engine string and returns null on drift', () => {
  assert.deepEqual(parseCapturedTrayText('Captured — White: 0 | Black: 0'), { white: 0, black: 0 });
  assert.deepEqual(parseCapturedTrayText('Captured — White: 5 | Black: 12'), { white: 5, black: 12 });
  assert.equal(parseCapturedTrayText('Unexpected format'), null);
  assert.equal(parseCapturedTrayText(''), null);
  assert.equal(parseCapturedTrayText(null), null);
});

test('parseMaterialAdvantage parses side and numeric advantage from classes and text', () => {
  assert.deepEqual(parseMaterialAdvantage('Material: White +3', ['material-pill', 'adv-white']), {
    side: 'w',
    value: 3,
  });
  assert.deepEqual(parseMaterialAdvantage('Material: Black +9', ['material-pill', 'adv-black']), {
    side: 'b',
    value: 9,
  });
  assert.deepEqual(parseMaterialAdvantage('Material: Even', ['material-pill', 'adv-even']), {
    side: 'even',
    value: 0,
  });
  assert.deepEqual(parseMaterialAdvantage('Material: White +2', []), {
    side: 'w',
    value: 2,
  });
});

test('resolveBottomSide keeps White at bottom for local and AI self-play, follows playerColor otherwise', () => {
  assert.equal(resolveBottomSide('single', 'w', false), 'w');
  assert.equal(resolveBottomSide('single', 'b', false), 'b');
  assert.equal(resolveBottomSide('multi', 'w', false), 'w');
  assert.equal(resolveBottomSide('multi', 'b', false), 'b');
  assert.equal(resolveBottomSide('local', 'b', false), 'w');
  assert.equal(resolveBottomSide('single', 'b', true), 'w');
});

test('resolvePlayerStripLabels returns expected names for each mode', () => {
  assert.deepEqual(resolvePlayerStripLabels({ gameMode: 'single', playerColor: 'w', aiSelfPlay: false }), {
    whiteLabel: 'You · White',
    blackLabel: 'Stockfish · Black',
  });
  assert.deepEqual(resolvePlayerStripLabels({ gameMode: 'single', playerColor: 'b', aiSelfPlay: false }), {
    whiteLabel: 'Stockfish · White',
    blackLabel: 'You · Black',
  });
  assert.deepEqual(resolvePlayerStripLabels({ gameMode: 'single', playerColor: 'w', aiSelfPlay: true }), {
    whiteLabel: 'White · AI',
    blackLabel: 'Black · AI',
  });
  assert.deepEqual(resolvePlayerStripLabels({ gameMode: 'local', playerColor: 'w', aiSelfPlay: false }), {
    whiteLabel: 'White',
    blackLabel: 'Black',
  });
  assert.deepEqual(resolvePlayerStripLabels({ gameMode: 'multi', playerColor: 'b', aiSelfPlay: false }), {
    whiteLabel: 'Opponent · White',
    blackLabel: 'You · Black',
  });
});

test('parseMoveCountBadge extracts integer counts safely', () => {
  assert.equal(parseMoveCountBadge('0 moves'), 0);
  assert.equal(parseMoveCountBadge('1 move'), 1);
  assert.equal(parseMoveCountBadge('42 moves'), 42);
  assert.equal(parseMoveCountBadge(''), 0);
});
