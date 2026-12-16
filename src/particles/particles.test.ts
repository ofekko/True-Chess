import test from 'node:test';
import assert from 'node:assert/strict';
import { ParticlePool, GROUND_COLLIDE } from './particlePool.ts';
import { integrateParticles } from './integrator.ts';
import { AdaptiveDensity, QUALITY_SCALE, normalizeParticleQuality } from './adaptiveDensity.ts';
import { ParticleEngine, EmitterAccumulator, createEmitParams, PARTICLE_STEP_SECONDS } from './particleEngine.ts';
import { WORLD_PRESETS, UI_PRESETS } from './presets.ts';
import { CURVE, sampleCurve } from './curves.ts';

const ENV = { gravityY: -9.81, groundY: 0, restSpeed: 0.02 };

function seedParticle(pool: ParticlePool, x: number, y: number, z: number, vx: number, vy: number, vz: number, life = 10) {
  const i = pool.spawn();
  pool.pos.set([x, y, z], i * 3);
  pool.vel.set([vx, vy, vz], i * 3);
  pool.life[i] = life;
  pool.size[i] = 1;
  pool.alpha[i] = 1;
  pool.gravityScale[i] = 1;
  pool.dragLinear[i] = 0;
  pool.dragQuadratic[i] = 0;
  pool.bounce[i] = 0;
  pool.friction[i] = 0;
  pool.flags[i] = 0;
  return i;
}

test('pool: fixed capacity, packed live range, swap-remove keeps data, no reallocation', () => {
  const pool = new ParticlePool(4);
  const posRef = pool.pos;
  for (let k = 0; k < 4; k++) assert.equal(seedParticle(pool, k, 0, 0, 0, 0, 0), k);
  assert.equal(pool.isFull, true);
  assert.equal(pool.spawn(), -1, 'full pool refuses to spawn');
  pool.kill(1);
  assert.equal(pool.count, 3);
  // The last particle (x = 3) moved into slot 1
  assert.equal(pool.pos[3], 3);
  assert.deepEqual([pool.pos[0], pool.pos[6]], [0, 2]);
  pool.kill(7); // out of range: ignored
  assert.equal(pool.count, 3);
  assert.equal(pool.spawn(), 3);
  assert.equal(pool.pos, posRef, 'arrays are never reallocated');
  pool.clear();
  assert.equal(pool.count, 0);
  assert.throws(() => new ParticlePool(0));
});

test('integrator: gravity, drag, ground bounce/friction and expiry', () => {
  const pool = new ParticlePool(8);
  const h = PARTICLE_STEP_SECONDS;
  // Free fall for 0.5 s from 10 m: y = 10 - g t^2 / 2 (semi-implicit Euler error ~ g h t / 2)
  const a = seedParticle(pool, 0, 10, 0, 0, 0, 0);
  // Linear drag only: speed decays ~ exp(-k t)
  const b = seedParticle(pool, 0, 50, 0, 2, 0, 0);
  pool.gravityScale[b] = 0;
  pool.dragLinear[b] = 3;
  for (let s = 0; s < 120; s++) integrateParticles(pool, h, ENV);
  assert.ok(Math.abs(pool.pos[a * 3 + 1] - (10 - 0.5 * 9.81 * 0.25)) < 0.02);
  assert.ok(Math.abs(pool.vel[b * 3] - 2 * Math.exp(-1.5)) < 0.01);

  // Ground: lands, bounces lower, slides to a stop, never sinks
  pool.clear();
  const c = seedParticle(pool, 0, 0.5, 0, 1, 0, 0);
  pool.flags[c] = GROUND_COLLIDE;
  pool.bounce[c] = 0.4;
  pool.friction[c] = 12;
  let minY = Infinity;
  let peakAfterBounce = 0;
  let bounced = false;
  for (let s = 0; s < 240 * 3; s++) {
    integrateParticles(pool, h, ENV);
    minY = Math.min(minY, pool.pos[1]);
    if (pool.vel[1] > 0) bounced = true;
    if (bounced) peakAfterBounce = Math.max(peakAfterBounce, pool.pos[1]);
  }
  assert.ok(minY >= 0, 'never below ground');
  assert.ok(bounced && peakAfterBounce > 0.02 && peakAfterBounce < 0.5 * 0.4 * 0.4 + 0.02);
  assert.ok(Math.abs(pool.vel[0]) < 1e-3 && pool.vel[1] === 0, 'comes to rest');

  // Expiry
  pool.clear();
  seedParticle(pool, 0, 1, 0, 0, 0, 0, 0.1);
  for (let s = 0; s < 30; s++) integrateParticles(pool, h, ENV);
  assert.equal(pool.count, 0);
});

function runScenario(frameDts: number[], seed = 7) {
  const engine = new ParticleEngine({ capacity: 512, env: { gravityY: -9.81, groundY: 0.775, restSpeed: 0.02 }, seed });
  const p = createEmitParams();
  p.dirX = -1; p.dirY = 0.35; p.dirZ = 0.2; p.r = 0.9; p.g = 0.88; p.b = 0.84;
  engine.emit(WORLD_PRESETS.captureDust, 0.2, 1.0, -0.3, p);
  engine.emit(WORLD_PRESETS.captureGlint, 0.2, 1.0, -0.3, p);
  engine.emit(WORLD_PRESETS.captureGrit, 0.2, 1.0, -0.3, p);
  p.dirX = 0.3; p.dirY = 0.2; p.dirZ = 0;
  engine.emit(WORLD_PRESETS.dropPuff, 0, 0.775, 0, p);
  for (const dt of frameDts) engine.step(dt);
  return engine;
}

test('determinism: same seed gives bit-identical state, independent of frame pacing', () => {
  const at60 = runScenario(Array(60).fill(1 / 60));
  const at60b = runScenario(Array(60).fill(1 / 60));
  const at30 = runScenario(Array(30).fill(1 / 30));
  const jittery = runScenario([0.011, 0.023, 0.016, 0.019, 0.031].flatMap((d) => Array(6).fill(d)).concat([1 - 0.6]));
  const snap = (e: ParticleEngine) => ({ n: e.alive, pos: Array.from(e.pool.pos.subarray(0, e.alive * 3)), vel: Array.from(e.pool.vel.subarray(0, e.alive * 3)) });
  assert.ok(at60.alive > 40, 'scenario spawned particles: ' + at60.alive);
  assert.deepEqual(snap(at60), snap(at60b));
  assert.deepEqual(snap(at60), snap(at30), '1 s at 60 fps == 1 s at 30 fps (fixed 1/240 step)');
  assert.equal(jittery.alive > 0, true);
  const other = runScenario(Array(60).fill(1 / 60), 8);
  assert.notDeepEqual(snap(other).pos, snap(at60).pos, 'different seed, different particles');
});

test('emitter: cone, converge, ground and pool cap behave', () => {
  const engine = new ParticleEngine({ capacity: 64, env: ENV, seed: 3 });
  const p = createEmitParams();
  p.dirX = 0; p.dirY = 0; p.dirZ = 1;
  const n = engine.emit(WORLD_PRESETS.captureDust, 0, 1, 0, p, 40);
  assert.equal(n, 40);
  const cosSpread = Math.cos(WORLD_PRESETS.captureDust.spread);
  for (let i = 0; i < n; i++) {
    const vx = engine.pool.vel[i * 3], vy = engine.pool.vel[i * 3 + 1], vz = engine.pool.vel[i * 3 + 2];
    assert.ok(vz / Math.hypot(vx, vy, vz) >= cosSpread - 1e-6, 'inside the cone');
  }
  // Cap: only 24 more fit
  assert.equal(engine.emit(WORLD_PRESETS.captureDust, 0, 1, 0, p, 100), 24);
  assert.equal(engine.alive, 64);

  // Converge: particles close in on the origin over their life
  engine.clear();
  engine.emit(WORLD_PRESETS.selectConverge, 1, 1, 1, createEmitParams(), 16);
  const dist0 = Math.hypot(engine.pool.pos[0] - 1, engine.pool.pos[1] - 1, engine.pool.pos[2] - 1);
  for (let s = 0; s < 0.38 / PARTICLE_STEP_SECONDS; s++) engine.step(PARTICLE_STEP_SECONDS);
  const dist1 = Math.hypot(engine.pool.pos[0] - 1, engine.pool.pos[1] - 1, engine.pool.pos[2] - 1);
  assert.ok(dist0 > 0.19 && dist1 < dist0 * 0.25, dist0 + ' -> ' + dist1);

  // Everything expires and the engine goes idle (renderers stop drawing)
  for (let s = 0; s < 400; s++) engine.step(1 / 60);
  assert.equal(engine.idle, true);
  assert.equal(engine.step(1 / 60), 0, 'idle engine runs no steps');
});

test('adaptive density: backs off over budget, recovers with headroom, ignores stalls', () => {
  const d = new AdaptiveDensity();
  for (let k = 0; k < 300; k++) d.sample(1 / 30);
  assert.equal(d.scale, d.minScale, 'sustained 33 ms frames -> minimum density');
  d.sample(5); // a 5 s stall is ignored
  assert.equal(d.scale, d.minScale);
  let framesToRecover = 0;
  while (d.scale < 1 && framesToRecover < 2000) { d.sample(1 / 120); framesToRecover++; }
  assert.equal(d.scale, 1);
  assert.ok(framesToRecover > 100, 'recovers slowly (' + framesToRecover + ' frames)');
  // Stays at full on a healthy 60 fps device
  const healthy = new AdaptiveDensity();
  for (let k = 0; k < 600; k++) healthy.sample(1 / 60);
  assert.equal(healthy.scale, 1);
  // Short spike: drops a little, not to the floor
  for (let k = 0; k < 10; k++) healthy.sample(0.05);
  assert.ok(healthy.scale > 0.6 && healthy.scale < 1, String(healthy.scale));
});

test('quality: Full / Subtle / Off scale emission; Off emits nothing and clears', () => {
  assert.deepEqual(QUALITY_SCALE, { full: 1, subtle: 0.4, off: 0 });
  assert.equal(normalizeParticleQuality('subtle'), 'subtle');
  assert.equal(normalizeParticleQuality('bogus'), 'full');
  const count = (q: 'full' | 'subtle' | 'off') => {
    const e = new ParticleEngine({ capacity: 4096, env: ENV, seed: 11 });
    e.setQuality(q);
    let total = 0;
    for (let k = 0; k < 50; k++) total += e.emit(WORLD_PRESETS.dropPuff, 0, 0, 0, createEmitParams());
    return { total, e };
  };
  const full = count('full').total, subtle = count('subtle').total;
  const off = count('off');
  assert.ok(subtle > full * 0.3 && subtle < full * 0.5, full + ' vs ' + subtle);
  assert.equal(off.total, 0);
  const e = count('full').e;
  e.setQuality('off');
  assert.equal(e.alive, 0);

  // Continuous emitters carry fractions across frames
  const acc = new EmitterAccumulator();
  let sum = 0;
  for (let k = 0; k < 60; k++) sum += acc.take(UI_PRESETS.hoverMote.rate, 1 / 60);
  assert.equal(sum, 2);
});

test('curves: baked LUTs hit their keyframes', () => {
  assert.equal(sampleCurve(CURVE.fadeOut, 0), 1);
  assert.ok(Math.abs(sampleCurve(CURVE.fadeOut, 1)) < 1e-6);
  assert.ok(sampleCurve(CURVE.glint, 0.08) > 0.85);
  assert.ok(Math.abs(sampleCurve(CURVE.puff, 1) - 1.9) < 1e-6);
  assert.equal(sampleCurve(99, 0.5), 1, 'unknown id falls back to constant');
});
