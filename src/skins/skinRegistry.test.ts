import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SCULPTED_FINISHES,
  fractureSourceKey,
  getSculptedFinish,
  isSculptedFinishId,
  sculptedBoardYaw,
  sculptedPieceNodeFor,
  sculptedPieceNodeName,
} from './skinRegistry.ts';

test('sculpted registry: four finishes with unique ids and per-finish texture urls', () => {
  assert.deepEqual(SCULPTED_FINISHES.map((f) => f.id), ['cream-marble', 'copper-slate', 'walnut-oak', 'carrara-green']);
  const urls = SCULPTED_FINISHES.flatMap((f) => [f.albedo, f.normal, f.roughness]);
  assert.equal(new Set(urls).size, urls.length);
  for (const f of SCULPTED_FINISHES) {
    assert.ok(f.albedo.startsWith('./assets/skins/' + f.id + '/'));
    assert.equal(getSculptedFinish(f.id), f);
  }
  assert.throws(() => getSculptedFinish('nope' as never));
});

test('isSculptedFinishId rejects legacy skins and junk', () => {
  assert.equal(isSculptedFinishId('walnut-oak'), true);
  for (const v of ['marble', 'animated', 'classic', '', null, undefined, 3, {}]) assert.equal(isSculptedFinishId(v), false);
});

test('UV side mapping: White and Black use their own mesh (light vs dark atlas islands)', () => {
  assert.equal(sculptedPieceNodeName('knight', 'w'), 'knight_w');
  assert.equal(sculptedPieceNodeName('knight', 'b'), 'knight_b');
  assert.notEqual(sculptedPieceNodeName('pawn', 'w'), sculptedPieceNodeName('pawn', 'b'));
});

test('fracture source keys: per colour for sculpted skins (UVs differ), shared for marble', () => {
  assert.equal(fractureSourceKey('marble', 'pawn', 'w'), fractureSourceKey('marble', 'pawn', 'b'));
  assert.notEqual(fractureSourceKey('walnut-oak', 'pawn', 'w'), fractureSourceKey('walnut-oak', 'pawn', 'b'));
  assert.notEqual(fractureSourceKey('walnut-oak', 'pawn', 'w'), fractureSourceKey('cream-marble', 'pawn', 'w'));
});

test('per-finish side mapping: White always gets the light islands (walnut atlas is inverted)', () => {
  const cream = getSculptedFinish('cream-marble');
  const walnut = getSculptedFinish('walnut-oak');
  assert.equal(sculptedPieceNodeFor(cream, 'queen', 'w'), 'queen_w');
  assert.equal(sculptedPieceNodeFor(cream, 'queen', 'b'), 'queen_b');
  assert.equal(sculptedPieceNodeFor(walnut, 'queen', 'w'), 'queen_b');
  assert.equal(sculptedPieceNodeFor(walnut, 'queen', 'b'), 'queen_w');
  assert.equal(sculptedBoardYaw(cream), 0);
  assert.equal(sculptedBoardYaw(walnut), Math.PI / 2);
  assert.deepEqual(SCULPTED_FINISHES.filter((f) => f.swapSides).map((f) => f.id), ['walnut-oak']);
});
