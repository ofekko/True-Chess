import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FixedStepClock,
  createSpringState,
  shortestAngleDelta,
  smootherStep,
  stepSpring,
  MOTION_STEP_SECONDS,
} from './springs.ts';
import { DEFAULT_MOTION_TUNING, PieceMotion, knightHopProfile, turnLeadSeconds } from './pieceMotion.ts';
import { BumpSoundGate, detectBumps, bumpStrength } from './bumps.ts';

function runSpring(params: { frequency: number; damping: number; maxVelocity?: number; maxAcceleration?: number }, fps: number, seconds: number) {
  const s = createSpringState(0);
  const clock = new FixedStepClock();
  let peak = 0;
  for (let i = 0; i < Math.round(fps * seconds); i++) {
    const n = clock.advance(1 / fps);
    for (let k = 0; k < n; k++) stepSpring(s, 1, params, MOTION_STEP_SECONDS);
    peak = Math.max(peak, s.value);
  }
  return { s, peak };
}

test('critically damped spring converges with no overshoot', () => {
  const { s, peak } = runSpring({ frequency: 2, damping: 1 }, 60, 3);
  assert.ok(Math.abs(s.value - 1) < 1e-3);
  assert.ok(peak <= 1.0 + 1e-9, 'peak ' + peak);
});

test('motion springs used for settle overshoot by less than 2.5%', () => {
  for (const p of [DEFAULT_MOTION_TUNING.lean, DEFAULT_MOTION_TUNING.bumpShift, DEFAULT_MOTION_TUNING.settleY, DEFAULT_MOTION_TUNING.heading]) {
    const { s, peak } = runSpring(p, 60, 4);
    assert.ok(Math.abs(s.value - 1) < 2e-3, 'converges ' + JSON.stringify(p));
    assert.ok(peak < 1.025, 'overshoot ' + peak + ' for ' + JSON.stringify(p));
  }
});

test('spring trajectory is frame-rate independent (30/60/144 fps)', () => {
  const p = { frequency: 2.4, damping: 0.8 };
  const v30 = runSpring(p, 30, 1).s.value;
  const v60 = runSpring(p, 60, 1).s.value;
  const v144 = runSpring(p, 144, 1).s.value;
  assert.ok(Math.abs(v30 - v60) < 1e-6, v30 + ' vs ' + v60);
  assert.ok(Math.abs(v144 - v60) < 1e-6, v144 + ' vs ' + v60);
});

test('fixed step clock carries remainders', () => {
  const c = new FixedStepClock();
  let total = 0;
  for (let i = 0; i < 144; i++) total += c.advance(1 / 144);
  assert.equal(total, 240);
});

test('shortest angle delta wraps', () => {
  assert.ok(Math.abs(shortestAngleDelta(Math.PI - 0.1, -Math.PI + 0.1) - 0.2) < 1e-9);
  assert.ok(Math.abs(shortestAngleDelta(0, -0.5) + 0.5) < 1e-9);
});

test('smootherStep has flat ends', () => {
  assert.equal(smootherStep(0), 0);
  assert.equal(smootherStep(1), 1);
  assert.ok(smootherStep(0.01) < 1e-5);
});

/** Simulates a rook sliding 4 squares with smootherStep, then resting. */
function simulateSlide(fps: number) {
  const m = new PieceMotion();
  const L = 4 * 0.34;
  const T = 1.06;
  let maxLean = 0;
  let maxBackLean = 0;
  const frames = Math.round(fps * (T + 2.5));
  for (let i = 1; i <= frames; i++) {
    const t = i / fps;
    const x = L * smootherStep(t / T);
    const o = m.update(1 / fps, { x, y: 0, z: 0, targetHeading: Math.PI / 2 });
    maxLean = Math.max(maxLean, o.tiltX);
    maxBackLean = Math.min(maxBackLean, o.tiltX);
  }
  return { m, maxLean, maxBackLean, out: { ...m.output } };
}

test('travel lean is subtle, settles back exactly upright, and is fps independent', () => {
  const r60 = simulateSlide(60);
  assert.ok(r60.maxLean > 0.01 && r60.maxLean <= DEFAULT_MOTION_TUNING.maxLean + 0.01, 'lean ' + r60.maxLean);
  assert.equal(r60.out.tiltX, 0);
  assert.equal(r60.out.tiltZ, 0);
  assert.ok(r60.m.isAtRest(Math.PI / 2));
  const r30 = simulateSlide(30);
  const r144 = simulateSlide(144);
  assert.ok(Math.abs(r30.maxLean - r60.maxLean) < 0.004, r30.maxLean + ' vs ' + r60.maxLean);
  assert.ok(Math.abs(r144.maxLean - r60.maxLean) < 0.004, r144.maxLean + ' vs ' + r60.maxLean);
});

test('heading turns with capped rate and no snap, ending exactly on target', () => {
  const m = new PieceMotion();
  m.reset(0, 0, 0);
  let prev = 0;
  let maxStep = 0;
  for (let i = 0; i < 180; i++) {
    const o = m.update(1 / 60, { x: 0, y: 0, z: 0, targetHeading: Math.PI });
    maxStep = Math.max(maxStep, Math.abs(o.heading - prev));
    prev = o.heading;
  }
  assert.ok(maxStep <= (DEFAULT_MOTION_TUNING.heading.maxVelocity! / 60) + 1e-9, 'step ' + maxStep);
  assert.ok(Math.abs(shortestAngleDelta(m.output.heading, Math.PI)) === 0);
  assert.ok(turnLeadSeconds(Math.PI) > 0 && turnLeadSeconds(0.05) === 0);
});

test('bumped piece wobbles and settles exactly home', () => {
  const m = new PieceMotion();
  m.reset(1, 1, 0);
  m.applyBump(1, 0, 1);
  let peakShift = 0;
  let peakTilt = 0;
  for (let i = 0; i < 60 * 4; i++) {
    const o = m.update(1 / 60, { x: 1, y: 0, z: 1, targetHeading: 0 });
    peakShift = Math.max(peakShift, Math.abs(o.offsetX));
    peakTilt = Math.max(peakTilt, Math.abs(o.tiltX));
  }
  assert.ok(peakShift > 0.01 && peakShift < 0.05, 'shift ' + peakShift);
  assert.ok(peakTilt > 0.03 && peakTilt < 0.15, 'tilt ' + peakTilt);
  assert.ok(m.isAtRest(0), JSON.stringify(m.output));
});

test('graze is much smaller than a hard hit', () => {
  const graze = bumpStrength(0.004, 0.15);
  const hard = bumpStrength(0.05, 0.8);
  assert.ok(graze < 0.1 && hard > 0.9, graze + ' ' + hard);
});

test('swept detection catches a fast pass that skips over a neighbour between frames', () => {
  const contacts = detectBumps(
    { id: 'm', prevX: -0.5, prevZ: 0, x: 0.5, z: 0, baseHeight: 0, radius: 0.14, vx: 3, vz: 0 },
    [{ id: 'o', x: 0, z: 0.25, radius: 0.14, height: 0.4 }]
  );
  assert.equal(contacts.length, 1);
  assert.ok(contacts[0].nz > 0.99);
  const over = detectBumps(
    { id: 'm', prevX: -0.5, prevZ: 0, x: 0.5, z: 0, baseHeight: 0.5, radius: 0.14, vx: 3, vz: 0 },
    [{ id: 'o', x: 0, z: 0.25, radius: 0.14, height: 0.4 }]
  );
  assert.equal(over.length, 0);
});

test('bump sound gate applies threshold, pair and global cooldowns', () => {
  const g = new BumpSoundGate();
  assert.equal(g.tryPlay('a|b', 0.05, 0), null);
  const v = g.tryPlay('a|b', 1, 0);
  assert.ok(v !== null && v >= 0.12 && v <= 0.2);
  assert.equal(g.tryPlay('a|c', 1, 0.05), null, 'global cooldown');
  assert.equal(g.tryPlay('a|b', 1, 0.3), null, 'pair cooldown');
  assert.ok(g.tryPlay('a|c', 1, 0.3) !== null);
});

test('knight hop has anticipation, air and landing phases', () => {
  assert.equal(knightHopProfile(0.05).phase, 'anticipation');
  assert.equal(knightHopProfile(0.05).travel, 0);
  const mid = knightHopProfile(0.5);
  assert.equal(mid.phase, 'air');
  assert.ok(mid.lift > 0.99);
  assert.equal(knightHopProfile(0.95).travel, 1);
});
