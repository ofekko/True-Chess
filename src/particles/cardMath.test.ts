import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ATLAS_FRAMES, atlasFrame, atlasFrameUv, cardSpin, cardRotation, cardScreenPx, CARD_MAX_SCREEN_FRACTION,
  cardKeyLight, glintFacet, glintFlash, gritLodScale, GRIT_LOD_NEAR, gritEnabled, shaftEnabled,
  shaftEnvelope, SHAFT_DURATION, SHAFT_FADE_IN, softFade, sortBackToFront,
} from './cardMath.ts';
import { CURVE, sampleCurve } from './curves.ts';
import { ParticleEngine, createEmitParams } from './particleEngine.ts';
import { WORLD_PRESETS } from './presets.ts';
import { GRIT } from './particlePool.ts';

test('atlas frames cover all 15 cells and map to the 5x3 grid', () => {
  const seen = new Set<number>();
  for (let i = 0; i < 2000; i++) seen.add(atlasFrame(i / 2000));
  assert.equal(seen.size, ATLAS_FRAMES);
  for (const f of seen) assert.ok(f >= 0 && f < ATLAS_FRAMES);
  assert.deepEqual(atlasFrameUv(0).map((v) => +v.toFixed(4)), [0, 0.6667, 0.2, 0.3333]);
  assert.deepEqual(atlasFrameUv(14).map((v) => +v.toFixed(4)), [0.8, 0, 0.2, 0.3333]);
});

test('cards spin slowly in either direction from a random start', () => {
  let neg = 0, pos = 0;
  for (let i = 0; i < 500; i++) {
    const s = cardSpin(i / 500);
    assert.ok(Math.abs(s) >= 0.15 && Math.abs(s) <= 0.7);
    if (s < 0) neg++; else pos++;
  }
  assert.ok(neg > 100 && pos > 100);
  const seed = 0.37;
  assert.ok(Math.abs(cardRotation(seed, 2) - cardRotation(seed, 0) - cardSpin(seed) * 2) < 1e-9);
});

test('smoke cards billow out while they thin', () => {
  assert.ok(sampleCurve(CURVE.billow, 1) > sampleCurve(CURVE.billow, 0.3));
  assert.ok(sampleCurve(CURVE.billow, 0.3) > sampleCurve(CURVE.billow, 0));
  assert.equal(sampleCurve(CURVE.smoke, 0), 0);
  assert.ok(sampleCurve(CURVE.smoke, 0.09) > 0.85);
  assert.ok(sampleCurve(CURVE.smoke, 0.7) < sampleCurve(CURVE.smoke, 0.3));
  assert.equal(sampleCurve(CURVE.smoke, 1), 0);
  for (const name of ['captureDust', 'dropPuff', 'dragDust'] as const) {
    assert.equal(WORLD_PRESETS[name].sizeCurve, CURVE.billow, name);
    assert.equal(WORLD_PRESETS[name].opacityCurve, CURVE.smoke, name);
  }
});

test('card screen size is capped to bound overdraw', () => {
  assert.ok(Math.abs(cardScreenPx(0.1, 800, 2, 1000) - 0.1 * 1.7 * 400) < 1e-9);
  assert.equal(cardScreenPx(0.2, 800, 0.1, 1000), 1000 * CARD_MAX_SCREEN_FRACTION);
});

test('card lighting: brighter on the side facing the key light, darker underneath', () => {
  const L = [0, 0.8, 0.6];
  const top = cardKeyLight(0, 0.9, L[0], L[1], L[2]);
  const bottom = cardKeyLight(0, -0.9, L[0], L[1], L[2]);
  const centre = cardKeyLight(0, 0, L[0], L[1], L[2]);
  assert.ok(top > centre && centre > bottom, `${top} ${centre} ${bottom}`);
  assert.ok(bottom >= 0 && top <= 1);
});

test('glints flash only when the facet mirrors the key light toward the eye', () => {
  const l = [0, 1, 0], v = [0, 1, 0];
  assert.ok(glintFlash([0, 1, 0], l, v) > 0.99);
  assert.equal(glintFlash([0, -1, 0], l, v), 0);
  assert.ok(glintFlash([Math.SQRT1_2, Math.SQRT1_2, 0], l, v) < 1e-6);
  // Over random facets only a small share flashes noticeably
  let lit = 0;
  for (let i = 0; i < 1000; i++) {
    const n = glintFacet(i / 1000);
    assert.ok(Math.abs(Math.hypot(n[0], n[1], n[2]) - 1) < 1e-9);
    if (glintFlash(n, l, v) > 0.3) lit++;
  }
  assert.ok(lit > 0 && lit < 120, String(lit));
});

test('grit LOD: shards near the camera, fading out at the edge, none beyond', () => {
  assert.equal(gritLodScale(0.5), 1);
  assert.equal(gritLodScale(GRIT_LOD_NEAR), 0);
  assert.equal(gritLodScale(5), 0);
  const edge = gritLodScale(GRIT_LOD_NEAR * 0.9);
  assert.ok(edge > 0 && edge < 1);
  assert.equal(gritEnabled('full', 'normal'), true);
  assert.equal(gritEnabled('subtle', 'minimal'), true);
  assert.equal(gritEnabled('off', 'normal'), false);
  assert.equal(gritEnabled('full', 'off'), false);
});

test('light shaft only on Full in normal mode; envelope rises, holds and fades', () => {
  assert.equal(shaftEnabled('full', 'normal'), true);
  assert.equal(shaftEnabled('subtle', 'normal'), false);
  assert.equal(shaftEnabled('off', 'normal'), false);
  assert.equal(shaftEnabled('full', 'minimal'), false);
  assert.equal(shaftEnabled('full', 'off'), false);
  assert.equal(shaftEnvelope(0), 0);
  assert.ok(shaftEnvelope(SHAFT_FADE_IN * 0.5) > 0 && shaftEnvelope(SHAFT_FADE_IN * 0.5) < 1);
  assert.equal(shaftEnvelope(SHAFT_FADE_IN + 0.1), 1);
  assert.ok(shaftEnvelope(SHAFT_DURATION - 0.2) < 0.1);
  assert.equal(shaftEnvelope(SHAFT_DURATION), 0);
});

test('soft fade: zero at contact, full once clear', () => {
  assert.equal(softFade(2, 2, 0.03), 0);
  assert.equal(softFade(2, 1.9, 0.03), 1);
  assert.equal(softFade(1.9, 2, 0.03), 0);
  const mid = softFade(2.015, 2, 0.03);
  assert.ok(mid > 0.4 && mid < 0.6);
});

test('radix sort orders back to front, stably, without allocating', () => {
  const n = 300;
  const keys = new Uint16Array(n), order = new Uint16Array(n), tmp = new Uint16Array(n), counts = new Uint32Array(256);
  for (let i = 0; i < n; i++) keys[i] = (i * 7919) % 65536;
  keys[10] = keys[20] = 5000;
  sortBackToFront(keys, n, order, tmp, counts);
  for (let i = 1; i < n; i++) assert.ok(keys[order[i - 1]] >= keys[order[i]]);
  assert.equal(new Set(order).size, n);
  assert.ok(order.indexOf(10) < order.indexOf(20));
});

test('capture grit particles carry the GRIT flag and a seed', () => {
  const e = new ParticleEngine({ capacity: 64, env: { gravityY: -9.81, groundY: 0, restSpeed: 0.02 }, seed: 3 });
  const n = e.emit(WORLD_PRESETS.captureGrit, 0, 0.1, 0, createEmitParams());
  assert.ok(n > 0);
  for (let i = 0; i < e.pool.count; i++) {
    assert.ok(e.pool.flags[i] & GRIT);
    assert.ok(e.pool.seed[i] >= 0 && e.pool.seed[i] < 1);
  }
  e.emit(WORLD_PRESETS.captureDust, 0, 0.1, 0, createEmitParams());
  let dust = 0;
  for (let i = 0; i < e.pool.count; i++) if (!(e.pool.flags[i] & GRIT)) dust++;
  assert.ok(dust > 0);
});
