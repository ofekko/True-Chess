import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAnalysisCommands,
  evalToWhiteShare,
  fenPositionKey,
  formatEval,
  parseInfoScore,
  toWhitePerspective,
} from './stockfishProtocol.ts';

test('parseInfoScore parses exact cp, mate, depth, bound, and multipv lines', () => {
  assert.deepEqual(
    parseInfoScore('info depth 12 seldepth 16 multipv 1 score cp 142 nodes 5000 pv e2e4'),
    { depth: 12, cp: 142, bound: false, multipv: 1 }
  );
  assert.deepEqual(
    parseInfoScore('info depth 9 score cp -85 lowerbound nodes 1200 pv d7d5'),
    { depth: 9, cp: -85, bound: true, multipv: 1 }
  );
  assert.deepEqual(
    parseInfoScore('info depth 14 score mate -2 upperbound pv h4f2'),
    { depth: 14, mate: -2, bound: true, multipv: 1 }
  );
  assert.deepEqual(
    parseInfoScore('info depth 10 multipv 2 score cp 35 pv g1f3'),
    { depth: 10, cp: 35, bound: false, multipv: 2 }
  );
  assert.equal(parseInfoScore('info string NNUE evaluation'), null);
  assert.equal(parseInfoScore('bestmove e2e4 ponder e7e5'), null);
  assert.equal(parseInfoScore(''), null);
});

test('toWhitePerspective normalizes side-to-move scores to White perspective', () => {
  assert.equal(toWhitePerspective(140, 'w'), 140);
  assert.equal(toWhitePerspective(140, 'b'), -140);
  assert.equal(toWhitePerspective(-60, 'b'), 60);
  assert.equal(toWhitePerspective(3, 'b'), -3);
  assert.equal(toWhitePerspective(0, 'b'), 0);
});

test('evalToWhiteShare maps cp and mate smoothly and clamps to [4, 96]', () => {
  assert.equal(evalToWhiteShare({ whiteCp: 0, mate: null }), 50);
  const plus100 = evalToWhiteShare({ whiteCp: 100, mate: null });
  assert.ok(Math.abs(plus100 - 62.246) < 0.1, `expected ~62.2, got ${plus100}`);
  const minus100 = evalToWhiteShare({ whiteCp: -100, mate: null });
  assert.ok(Math.abs(minus100 - 37.754) < 0.1, `expected ~37.8, got ${minus100}`);
  assert.equal(evalToWhiteShare({ whiteCp: 2000, mate: null }), 96);
  assert.equal(evalToWhiteShare({ whiteCp: -2000, mate: null }), 4);
  assert.equal(evalToWhiteShare({ whiteCp: null, mate: 3 }), 96);
  assert.equal(evalToWhiteShare({ whiteCp: null, mate: -2 }), 4);
  assert.equal(evalToWhiteShare({ whiteCp: null, mate: 0 }, 'b'), 96);
  assert.equal(evalToWhiteShare({ whiteCp: null, mate: 0 }, 'w'), 4);
  assert.equal(evalToWhiteShare(null), 50);
});

test('formatEval renders signed pawns, mate strings, 0.0, and em-dash honestly', () => {
  assert.equal(formatEval({ whiteCp: 142, mate: null }), '+1.4');
  assert.equal(formatEval({ whiteCp: -64, mate: null }), '−0.6');
  assert.equal(formatEval({ whiteCp: 3, mate: null }), '0.0');
  assert.equal(formatEval({ whiteCp: -4, mate: null }), '0.0');
  assert.equal(formatEval({ whiteCp: null, mate: 3 }), 'M3');
  assert.equal(formatEval({ whiteCp: null, mate: -2 }), '−M2');
  assert.equal(formatEval({ whiteCp: null, mate: null }), '—');
  assert.equal(formatEval(null), '—');
});

test('fenPositionKey compares first 4 FEN fields and buildAnalysisCommands uses full strength', () => {
  assert.equal(
    fenPositionKey('rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1'),
    'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq -'
  );
  const cmds = buildAnalysisCommands('8/8/8/8/8/8/8/K6k w - - 0 1', 10, 400);
  assert.deepEqual(cmds, [
    'setoption name Skill Level value 20',
    'setoption name UCI_LimitStrength value false',
    'position fen 8/8/8/8/8/8/8/K6k w - - 0 1',
    'go depth 10 movetime 400',
  ]);
});
