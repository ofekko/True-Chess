/**
 * Per-piece visual motion layer: lean from momentum, weighted settle, eased heading turns,
 * knight-hop shaping and bump reactions. The engine keeps each piece's root object at its
 * logical square/heading; this layer only produces a small offset + tilt + heading lag that is
 * applied to an inner pivot, so it can never move a piece off its square or change game state.
 */
import {
  FixedStepClock,
  createSpringState,
  shortestAngleDelta,
  smootherStep,
  stepAngleSpring,
  stepSpring,
  type SpringParams,
  type SpringState,
} from './springs.ts';

export interface MotionTuning {
  /** Critically damped follower on the root position; its velocity/acceleration drive the lean. */
  follow: SpringParams;
  /** Body tilt from momentum (lightly under-damped: weighted, no visible bounce). */
  lean: SpringParams;
  /** Lean into travel per m/s of speed (rad per m/s). */
  leanSpeedGain: number;
  /** Inertial lean against acceleration (rad per m/s^2): top lags on take-off, carries forward on stopping. */
  leanInertiaGain: number;
  /** Hard cap on momentum lean (rad). */
  maxLean: number;
  /** Heading follower: eased angular acceleration, capped turn rate. */
  heading: SpringParams;
  /** Bumped piece shift (m) and tilt (rad) springs. */
  bumpShift: SpringParams;
  bumpTilt: SpringParams;
  /** Vertical settle (landing absorption). */
  settleY: SpringParams;
  /** Peak impulse at strength 1: shift velocity (m/s) and tilt rate (rad/s). */
  bumpShiftImpulse: number;
  bumpTiltImpulse: number;
  /** Residuals below these are snapped to exactly zero once at rest. */
  restEpsilon: number;
  restVelocityEpsilon: number;
}

export const DEFAULT_MOTION_TUNING: MotionTuning = {
  follow: { frequency: 4.5, damping: 1 },
  lean: { frequency: 2.4, damping: 0.8 },
  leanSpeedGain: 0.05,
  leanInertiaGain: 0.0065,
  maxLean: 0.085,
  heading: { frequency: 1.5, damping: 1, maxVelocity: 3.6, maxAcceleration: 16 },
  bumpShift: { frequency: 3.0, damping: 0.75 },
  bumpTilt: { frequency: 3.6, damping: 0.38 },
  settleY: { frequency: 4.0, damping: 0.9 },
  bumpShiftImpulse: 0.55,
  bumpTiltImpulse: 1.9,
  restEpsilon: 1e-4,
  restVelocityEpsilon: 2e-3,
};

/** A root jump larger than this in one frame is a teleport (reset/restore), not travel (m). */
export const TELEPORT_DISTANCE = 0.25;

export interface MotionInput {
  /** Root (logical) world position this frame. */
  x: number;
  y: number;
  z: number;
  /** Heading the game logic wants (root rotation.y). */
  targetHeading: number;
  /** Extra tilt added directly (e.g. marble capture lean), world xz tilt vector in rad. */
  externalTiltX?: number;
  externalTiltZ?: number;
  /** Extra lean target added to the momentum lean (e.g. knight anticipation), rad. */
  leanBiasX?: number;
  leanBiasZ?: number;
}

export interface MotionOutput {
  /** Smoothed heading to display (rad). */
  heading: number;
  /** World tilt vector: the top of the piece leans toward (tiltX, tiltZ), magnitude = angle in rad. */
  tiltX: number;
  tiltZ: number;
  /** World offset from the root (m). */
  offsetX: number;
  offsetY: number;
  offsetZ: number;
}

function snapIfRest(s: SpringState, target: number, eps: number, vEps: number): boolean {
  if (Math.abs(s.value - target) < eps && Math.abs(s.velocity) < vEps) {
    s.value = target;
    s.velocity = 0;
    return true;
  }
  return false;
}

export class PieceMotion {
  private readonly clock = new FixedStepClock();
  private initialized = false;
  readonly followX = createSpringState();
  readonly followZ = createSpringState();
  readonly leanX = createSpringState();
  readonly leanZ = createSpringState();
  readonly heading = createSpringState();
  readonly shiftX = createSpringState();
  readonly shiftZ = createSpringState();
  readonly tiltX = createSpringState();
  readonly tiltZ = createSpringState();
  readonly settleY = createSpringState();
  /** Continuous yield target while a mover overlaps this piece (reset every frame by the solver). */
  pushX = 0;
  pushZ = 0;
  /** Last frame's root position: the input is interpolated across sub-steps so a 30 fps frame
   *  feeds the follower a ramp, not a step (keeps lean identical across frame rates). */
  private lastX = 0;
  private lastZ = 0;
  readonly output: MotionOutput = { heading: 0, tiltX: 0, tiltZ: 0, offsetX: 0, offsetY: 0, offsetZ: 0 };

  readonly tuning: MotionTuning;
  constructor(tuning: MotionTuning = DEFAULT_MOTION_TUNING) {
    this.tuning = tuning;
  }

  /** Snap everything to rest at the given pose (new piece, board reset, animations disabled). */
  reset(x: number, z: number, heading: number): void {
    this.initialized = true;
    this.clock.reset();
    for (const s of [this.leanX, this.leanZ, this.shiftX, this.shiftZ, this.tiltX, this.tiltZ, this.settleY]) {
      s.value = 0;
      s.velocity = 0;
    }
    this.followX.value = x;
    this.followZ.value = z;
    this.followX.velocity = this.followZ.velocity = 0;
    this.lastX = x;
    this.lastZ = z;
    this.heading.value = heading;
    this.heading.velocity = 0;
    this.pushX = this.pushZ = 0;
    const o = this.output;
    o.heading = heading;
    o.tiltX = o.tiltZ = o.offsetX = o.offsetY = o.offsetZ = 0;
  }

  /** Smoothed planar velocity of the piece (m/s). */
  get velocityX(): number {
    return this.followX.velocity;
  }
  get velocityZ(): number {
    return this.followZ.velocity;
  }

  /** Bump impulse pushing this piece along unit normal (nx, nz) with strength in [0, 1]. */
  applyBump(nx: number, nz: number, strength: number): void {
    const s = Math.max(0, Math.min(1, strength));
    const t = this.tuning;
    this.shiftX.velocity += nx * s * t.bumpShiftImpulse;
    this.shiftZ.velocity += nz * s * t.bumpShiftImpulse;
    this.tiltX.velocity += nx * s * t.bumpTiltImpulse;
    this.tiltZ.velocity += nz * s * t.bumpTiltImpulse;
  }

  /** Landing absorption: a brief downward give plus a forward pitch along (dirX, dirZ). */
  applyLanding(dirX: number, dirZ: number, strength: number): void {
    const s = Math.max(0, Math.min(1, strength));
    this.settleY.velocity -= 0.09 * s;
    this.leanX.velocity += dirX * 0.9 * s;
    this.leanZ.velocity += dirZ * 0.9 * s;
  }

  update(dt: number, input: MotionInput): MotionOutput {
    if (!this.initialized) this.reset(input.x, input.z, input.targetHeading);
    const t = this.tuning;
    if (Math.hypot(input.x - this.lastX, input.z - this.lastZ) > TELEPORT_DISTANCE) {
      // Board reset / snapshot restore / instant move: re-seat the follower instead of lurching
      this.followX.value = this.lastX = input.x;
      this.followZ.value = this.lastZ = input.z;
      this.followX.velocity = this.followZ.velocity = 0;
    }
    const steps = this.clock.advance(dt);
    const h = this.clock.step;
    for (let i = 0; i < steps; i++) {
      const prevVx = this.followX.velocity;
      const prevVz = this.followZ.velocity;
      const k = (i + 1) / steps;
      stepSpring(this.followX, this.lastX + (input.x - this.lastX) * k, t.follow, h);
      stepSpring(this.followZ, this.lastZ + (input.z - this.lastZ) * k, t.follow, h);
      const vx = this.followX.velocity;
      const vz = this.followZ.velocity;
      const ax = (vx - prevVx) / h;
      const az = (vz - prevVz) / h;
      let lx = t.leanSpeedGain * vx - t.leanInertiaGain * ax + (input.leanBiasX ?? 0);
      let lz = t.leanSpeedGain * vz - t.leanInertiaGain * az + (input.leanBiasZ ?? 0);
      const mag = Math.hypot(lx, lz);
      if (mag > t.maxLean) {
        lx *= t.maxLean / mag;
        lz *= t.maxLean / mag;
      }
      stepSpring(this.leanX, lx, t.lean, h);
      stepSpring(this.leanZ, lz, t.lean, h);
      stepAngleSpring(this.heading, input.targetHeading, t.heading, h);
      stepSpring(this.shiftX, this.pushX, t.bumpShift, h);
      stepSpring(this.shiftZ, this.pushZ, t.bumpShift, h);
      stepSpring(this.tiltX, 0, t.bumpTilt, h);
      stepSpring(this.tiltZ, 0, t.bumpTilt, h);
      stepSpring(this.settleY, 0, t.settleY, h);
    }
    if (steps > 0) {
      this.lastX = input.x;
      this.lastZ = input.z;
    }
    this.settleResiduals(input);
    const o = this.output;
    o.heading = this.heading.value;
    o.tiltX = this.leanX.value + this.tiltX.value + (input.externalTiltX ?? 0);
    o.tiltZ = this.leanZ.value + this.tiltZ.value + (input.externalTiltZ ?? 0);
    o.offsetX = this.shiftX.value;
    o.offsetY = this.settleY.value;
    o.offsetZ = this.shiftZ.value;
    return o;
  }

  private settleResiduals(input: MotionInput): void {
    const { restEpsilon: e, restVelocityEpsilon: v } = this.tuning;
    snapIfRest(this.shiftX, this.pushX, e, v);
    snapIfRest(this.shiftZ, this.pushZ, e, v);
    snapIfRest(this.tiltX, 0, e, v);
    snapIfRest(this.tiltZ, 0, e, v);
    snapIfRest(this.settleY, 0, e, v);
    if (snapIfRest(this.followX, input.x, e, v) && snapIfRest(this.followZ, input.z, e, v)) {
      snapIfRest(this.leanX, input.leanBiasX ?? 0, e, v);
      snapIfRest(this.leanZ, input.leanBiasZ ?? 0, e, v);
    }
    const dh = shortestAngleDelta(this.heading.value, input.targetHeading);
    if (Math.abs(dh) < e && Math.abs(this.heading.velocity) < v) {
      this.heading.value = input.targetHeading;
      this.heading.velocity = 0;
    }
  }

  /** True when the piece shows exactly its logical pose (no offset, tilt or heading lag). */
  isAtRest(targetHeading: number): boolean {
    const o = this.output;
    return (
      o.tiltX === 0 &&
      o.tiltZ === 0 &&
      o.offsetX === 0 &&
      o.offsetY === 0 &&
      o.offsetZ === 0 &&
      this.heading.velocity === 0 &&
      shortestAngleDelta(o.heading, targetHeading) === 0
    );
  }
}

/** Time to spend turning in place before translating, for a heading change of |delta| rad. */
export function turnLeadSeconds(deltaHeading: number, tuning: MotionTuning = DEFAULT_MOTION_TUNING): number {
  const a = Math.abs(deltaHeading);
  if (a < 0.15) return 0;
  const vmax = tuning.heading.maxVelocity ?? 3.6;
  // Start moving once roughly 40% of the turn is done; the rest blends with the first steps
  return Math.min(0.32, (a / vmax) * 0.45);
}

export interface KnightHopSample {
  /** Horizontal progress 0..1. */
  travel: number;
  /** Vertical arc 0..1 (multiply by peak height). */
  lift: number;
  phase: 'anticipation' | 'air' | 'landing';
}

export const KNIGHT_HOP = { anticipationEnd: 0.16, landingStart: 0.84 } as const;

/**
 * Knight hop shaping over normalised move time u: a short anticipation (planted, weight back),
 * an airborne arc with eased horizontal travel, then a planted landing phase where the settle
 * springs absorb the weight.
 */
export function knightHopProfile(u: number): KnightHopSample {
  const { anticipationEnd: a, landingStart: l } = KNIGHT_HOP;
  if (u <= a) return { travel: 0, lift: 0, phase: 'anticipation' };
  if (u >= l) return { travel: 1, lift: 0, phase: 'landing' };
  const s = (u - a) / (l - a);
  // Gentle ease on horizontal travel; parabolic lift so vertical speed is real at take-off and touchdown
  const travel = 0.25 * s + 0.75 * smootherStep(s);
  return { travel, lift: 4 * s * (1 - s), phase: 'air' };
}
