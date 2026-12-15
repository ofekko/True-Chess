/**
 * Frame-rate independent second-order dynamics for piece motion.
 *
 * Every spring is integrated with semi-implicit (symplectic) Euler on a fixed internal step
 * (MOTION_STEP_SECONDS). Callers pass the real frame dt; a FixedStepClock turns it into a whole
 * number of fixed steps and carries the remainder, so 30, 60 and 144 fps runs produce the same
 * trajectory (up to one sub-step of phase). Purely visual: nothing here touches game state.
 */

export const MOTION_STEP_SECONDS = 1 / 240;
/** Upper bound on simulated time per frame, so a stalled tab cannot trigger a long catch-up loop. */
export const MOTION_MAX_FRAME_SECONDS = 0.1;

export interface SpringParams {
  /** Undamped natural frequency in Hz. */
  frequency: number;
  /** Damping ratio (zeta): 1 = critically damped (no overshoot), < 1 = light wobble. */
  damping: number;
  /** Optional clamp on |velocity| (units/s); used to cap turn rate. */
  maxVelocity?: number;
  /** Optional clamp on |acceleration| (units/s^2); gives eased angular acceleration. */
  maxAcceleration?: number;
}

export interface SpringState {
  value: number;
  velocity: number;
}

export function createSpringState(value = 0, velocity = 0): SpringState {
  return { value, velocity };
}

function clampAbs(v: number, limit: number | undefined): number {
  if (limit === undefined || !Number.isFinite(limit)) return v;
  return v > limit ? limit : v < -limit ? -limit : v;
}

/** One fixed step of x'' = w^2 (target - x) - 2 zeta w x', with optional accel/velocity clamps.
 *  Non-finite position, velocity or target (or a step that produces one) resets to rest at the target (0 if it is not finite). */
export function stepSpring(state: SpringState, target: number, params: SpringParams, h: number): void {
  if (!Number.isFinite(state.value) || !Number.isFinite(state.velocity) || !Number.isFinite(target)) {
    resetSpringToRest(state, target);
    return;
  }
  const w = 2 * Math.PI * params.frequency;
  let accel = w * w * (target - state.value) - 2 * params.damping * w * state.velocity;
  accel = clampAbs(accel, params.maxAcceleration);
  state.velocity = clampAbs(state.velocity + accel * h, params.maxVelocity);
  state.value += state.velocity * h;
  if (!Number.isFinite(state.value) || !Number.isFinite(state.velocity)) resetSpringToRest(state, target);
}

function resetSpringToRest(state: SpringState, target: number): void {
  state.value = Number.isFinite(target) ? target : 0;
  state.velocity = 0;
}

/** Wraps an angle difference into (-PI, PI]. */
export function shortestAngleDelta(from: number, to: number): number {
  let d = (to - from) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d <= -Math.PI) d += Math.PI * 2;
  return d;
}

/** Angle spring: chases the target along the shortest arc. */
export function stepAngleSpring(state: SpringState, targetAngle: number, params: SpringParams, h: number): void {
  if (!Number.isFinite(targetAngle)) targetAngle = state.value;
  stepSpring(state, state.value + shortestAngleDelta(state.value, targetAngle), params, h);
}

/** Splits variable frame dt into fixed MOTION_STEP_SECONDS steps, carrying the remainder. */
export class FixedStepClock {
  private accumulator = 0;
  readonly step: number;
  constructor(step: number = MOTION_STEP_SECONDS) {
    this.step = step;
  }

  /** Returns how many fixed steps to run for this frame. */
  advance(dt: number): number {
    if (!(dt > 0)) return 0;
    this.accumulator += Math.min(dt, MOTION_MAX_FRAME_SECONDS);
    // Tolerance keeps e.g. 1/60 = 4 x 1/240 from losing a step to floating point
    const steps = Math.floor(this.accumulator / this.step + 1e-9);
    this.accumulator = Math.max(0, this.accumulator - steps * this.step);
    return steps;
  }

  reset(): void {
    this.accumulator = 0;
  }
}

/**
 * Time on a move's clock. Follows the live "disable piece animations" setting every frame: when it is
 * off the clock jumps to the end so an in-flight move lands exactly on its destination and resolves
 * on the next step (game timing and AI scheduling run through the same finish path).
 */
export function resolveMoveElapsed(rawElapsed: number, turnLead: number, totalDuration: number, animationsEnabled: boolean): number {
  return animationsEnabled ? Math.max(0, rawElapsed - turnLead) : totalDuration;
}

/** Quintic smootherstep: zero velocity AND zero acceleration at both ends (no jerk spikes at start/stop). */
export function smootherStep(u: number): number {
  const x = u <= 0 ? 0 : u >= 1 ? 1 : u;
  return x * x * x * (x * (x * 6 - 15) + 10);
}
