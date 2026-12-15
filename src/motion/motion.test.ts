import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FixedStepClock,
  createSpringState,
  shortestAngleDelta,
  smootherStep,
  stepAngleSpring,
  stepSpring,
  resolveMoveElapsed,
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

test('spring step resets non-finite state or target to rest instead of propagating NaN', () => {
  const p = DEFAULT_MOTION_TUNING.lean;
  const h = MOTION_STEP_SECONDS;
  const a = createSpringState(Number.NaN, 3);
  stepSpring(a, 0.5, p, h);
  assert.deepEqual(a, { value: 0.5, velocity: 0 });
  const b = createSpringState(0.2, Number.POSITIVE_INFINITY);
  stepSpring(b, 0.5, p, h);
  assert.deepEqual(b, { value: 0.5, velocity: 0 });
  const c = createSpringState(0.2, 1);
  stepSpring(c, Number.NaN, p, h);
  assert.deepEqual(c, { value: 0, velocity: 0 });
  const d = createSpringState(0.2, 1);
  stepSpring(d, 1, { frequency: Number.NaN, damping: 1 }, h);
  assert.deepEqual(d, { value: 1, velocity: 0 });
  const e = createSpringState(1.25, 0.4);
  stepAngleSpring(e, Number.NaN, DEFAULT_MOTION_TUNING.heading, h);
  assert.ok(Number.isFinite(e.value) && Number.isFinite(e.velocity));
});

test('PieceMotion recovers from a non-finite input and keeps producing finite output', () => {
  const m = new PieceMotion();
  m.reset(0, 0, 0);
  m.update(1 / 60, { x: Number.NaN, y: 0, z: 0, targetHeading: 0 });
  let o = m.update(1 / 60, { x: 0, y: 0, z: 0, targetHeading: 0 });
  for (let i = 0; i < 600; i++) o = m.update(1 / 60, { x: 0, y: 0, z: 0, targetHeading: 0 });
  for (const v of Object.values(o)) assert.ok(Number.isFinite(v));
  assert.ok(m.isAtRest(0));
});

test('reset hard-zeroes every spring, velocity, bump push and the output (revert / new game)', () => {
  const m = new PieceMotion();
  m.reset(0, 0, 0);
  m.applyBump(1, 0, 1);
  m.applyLanding(0, 1, 1);
  m.pushX = 0.1;
  for (let i = 0; i < 20; i++) m.update(1 / 60, { x: i * 0.01, y: 0, z: 0, targetHeading: 1.2, externalTiltX: 0.1 });
  assert.ok(!m.isAtRest(1.2));
  m.reset(0.34, -0.17, 0);
  for (const s of [m.leanX, m.leanZ, m.shiftX, m.shiftZ, m.tiltX, m.tiltZ, m.settleY, m.heading, m.followX, m.followZ]) {
    assert.equal(s.velocity, 0);
  }
  assert.equal(m.pushX, 0);
  assert.equal(m.pushZ, 0);
  assert.equal(m.heading.value, 0);
  assert.equal(m.followX.value, 0.34);
  assert.equal(m.followZ.value, -0.17);
  const o = m.update(1 / 60, { x: 0.34, y: 0, z: -0.17, targetHeading: 0 });
  assert.deepEqual([o.tiltX, o.tiltZ, o.offsetX, o.offsetY, o.offsetZ, o.heading], [0, 0, 0, 0, 0, 0]);
  assert.ok(m.isAtRest(0));
});

test('move clock follows the live animations setting: disabling mid-move lands on the destination', () => {
  const total = 0.9;
  const lead = 0.2;
  assert.equal(resolveMoveElapsed(0.1, lead, total, true), 0);
  assert.ok(Math.abs(resolveMoveElapsed(0.5, lead, total, true) - 0.3) < 1e-12);
  // toggled off in flight: elapsed jumps to the end, so u = 1 and the move finishes on this very frame
  assert.equal(resolveMoveElapsed(0.5, lead, total, false), total);
  assert.equal(Math.min(1, resolveMoveElapsed(0.5, lead, total, false) / total), 1);
  // toggled back on later never exceeds the clock the move would have had
  assert.ok(resolveMoveElapsed(2, lead, total, true) >= total);
});
