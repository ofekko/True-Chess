/**
 * Lightweight rigid-chunk physics for fractured pieces (no physics engine): impulse from the attacker's
 * contact point, gravity, bounce + friction on the board plane, simple cylinder push-out against intact
 * pieces, settle detection, then shrink-out. Pure math on plain arrays so it is deterministic and testable;
 * integrated at the same fixed 1/240 s step as src/motion.
 */
import { MOTION_STEP_SECONDS } from '../motion/springs.ts';

export type Vec3 = [number, number, number];
export type Quat = [number, number, number, number];

export const FRACTURE_STEP_SECONDS = MOTION_STEP_SECONDS;

export interface FractureTuning {
  gravity: number;
  /** Speed (m/s) of a chunk right at the impact point, before falloff. */
  impactSpeed: number;
  /** Minimum outward speed every chunk gets (m/s). */
  baseSpeed: number;
  /** Distance (m) over which the impact speed falls off (exp(-d / falloff)). */
  falloffDistance: number;
  /** 0..1: how much of the launch direction follows the hit direction vs. radial spread. */
  backwardBias: number;
  liftMin: number;
  liftMax: number;
  spinMax: number;
  restitution: number;
  /** Horizontal velocity damping rate on board contact (1/s). */
  groundFriction: number;
  angularGroundDamping: number;
  settleSpeed: number;
  settleSpin: number;
  settleTime: number;
  holdAfterSettle: number;
  maxLife: number;
  shrinkDuration: number;
}

export const DEFAULT_FRACTURE_TUNING: FractureTuning = {
  gravity: 9.8,
  impactSpeed: 1.05,
  baseSpeed: 0.22,
  falloffDistance: 0.11,
  backwardBias: 0.72,
  liftMin: 0.25,
  liftMax: 0.75,
  spinMax: 7,
  restitution: 0.3,
  groundFriction: 7,
  angularGroundDamping: 9,
  settleSpeed: 0.05,
  settleSpin: 0.6,
  settleTime: 0.12,
  holdAfterSettle: 0.75,
  maxLife: 2.8,
  shrinkDuration: 0.5,
};

/** mulberry32: small seeded PRNG so a capture's launch is reproducible from its seed. */
export function createSeededRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface ChunkState {
  p: Vec3;
  v: Vec3;
  q: Quat;
  w: Vec3;
  /** Half extents of the chunk's local bounding box (already in world scale). */
  half: Vec3;
  age: number;
  restTime: number;
  settled: boolean;
  settledAge: number;
  /** 1 = full size; shrinks to 0 at the end of life. */
  scale: number;
  done: boolean;
}

export interface CylinderObstacle {
  x: number;
  z: number;
  radius: number;
  top: number;
}

export interface LaunchInput {
  center: Vec3;
  impact: Vec3;
  /** Horizontal hit direction (attacker -> captured); normalised internally. */
  direction: [number, number];
}

/** Initial linear + angular velocity of one chunk. Mostly along the hit direction, falling off with distance. */
export function launchChunk(input: LaunchInput, rng: () => number, tuning: FractureTuning = DEFAULT_FRACTURE_TUNING): { v: Vec3; w: Vec3 } {
  const dl = Math.hypot(input.direction[0], input.direction[1]) || 1;
  const dx = input.direction[0] / dl;
  const dz = input.direction[1] / dl;
  const rx = input.center[0] - input.impact[0];
  const ry = input.center[1] - input.impact[1];
  const rz = input.center[2] - input.impact[2];
  const dist = Math.hypot(rx, ry, rz);
  const rh = Math.hypot(rx, rz);
  // Radial (horizontal) spread away from the impact; fall back to the hit direction at the impact itself
  const radX = rh > 1e-6 ? rx / rh : dx;
  const radZ = rh > 1e-6 ? rz / rh : dz;
  const lateral = (rng() - 0.5) * 0.5;
  const b = tuning.backwardBias;
  let ux = dx * b + radX * (1 - b) + -dz * lateral;
  let uz = dz * b + radZ * (1 - b) + dx * lateral;
  const ul = Math.hypot(ux, uz) || 1;
  ux /= ul;
  uz /= ul;
  const falloff = Math.exp(-dist / Math.max(1e-4, tuning.falloffDistance));
  const speed = (tuning.baseSpeed + tuning.impactSpeed * falloff) * (0.8 + 0.4 * rng());
  const lift = (tuning.liftMin + (tuning.liftMax - tuning.liftMin) * rng()) * (0.45 + 0.55 * falloff);
  // Random spin axis, magnitude grows with the hit strength
  let ax = rng() * 2 - 1;
  let ay = rng() * 2 - 1;
  let az = rng() * 2 - 1;
  const al = Math.hypot(ax, ay, az) || 1;
  ax /= al;
  ay /= al;
  az /= al;
  const spin = tuning.spinMax * (0.25 + 0.75 * rng()) * (0.35 + 0.65 * falloff);
  return { v: [ux * speed, lift, uz * speed], w: [ax * spin, ay * spin, az * spin] };
}

export function createChunkState(center: Vec3, half: Vec3, q: Quat, launch: { v: Vec3; w: Vec3 }): ChunkState {
  return {
    p: [...center],
    v: [...launch.v],
    q: [...q],
    w: [...launch.w],
    half: [...half],
    age: 0,
    restTime: 0,
    settled: false,
    settledAge: 0,
    scale: 1,
    done: false,
  };
}

/** World-space half height of the chunk's oriented box (support distance along Y). */
export function supportHalfHeight(q: Quat, half: Vec3, scale = 1): number {
  const [x, y, z, w] = q;
  // Row 1 of the rotation matrix
  const r10 = 2 * (x * y + w * z);
  const r11 = 1 - 2 * (x * x + z * z);
  const r12 = 2 * (y * z - w * x);
  return (Math.abs(r10) * half[0] + Math.abs(r11) * half[1] + Math.abs(r12) * half[2]) * scale;
}

function integrateQuat(q: Quat, w: Vec3, dt: number): void {
  const [qx, qy, qz, qw] = q;
  const hx = w[0] * dt * 0.5;
  const hy = w[1] * dt * 0.5;
  const hz = w[2] * dt * 0.5;
  q[0] = qx + hx * qw + hy * qz - hz * qy;
  q[1] = qy + hy * qw + hz * qx - hx * qz;
  q[2] = qz + hz * qw + hx * qy - hy * qx;
  q[3] = qw - hx * qx - hy * qy - hz * qz;
  const l = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
  q[0] /= l;
  q[1] /= l;
  q[2] /= l;
  q[3] /= l;
}

function smoothstep01(x: number): number {
  const t = Math.min(1, Math.max(0, x));
  return t * t * (3 - 2 * t);
}

/** One fixed physics step for a chunk. */
export function stepChunk(c: ChunkState, dt: number, groundY: number, obstacles: readonly CylinderObstacle[] = [], tuning: FractureTuning = DEFAULT_FRACTURE_TUNING): void {
  if (c.done) return;
  c.age += dt;
  if (!c.settled) {
    c.v[1] -= tuning.gravity * dt;
    c.p[0] += c.v[0] * dt;
    c.p[1] += c.v[1] * dt;
    c.p[2] += c.v[2] * dt;
    integrateQuat(c.q, c.w, dt);

    // Intact pieces: push the chunk out of their footprint cylinder and damp the inward velocity
    const chunkR = Math.max(c.half[0], c.half[2]) * 0.6 * c.scale;
    for (const o of obstacles) {
      if (c.p[1] > o.top) continue;
      const ox = c.p[0] - o.x;
      const oz = c.p[2] - o.z;
      const d = Math.hypot(ox, oz);
      const minD = o.radius + chunkR;
      if (d < minD && d > 1e-6) {
        const nx = ox / d;
        const nz = oz / d;
        c.p[0] = o.x + nx * minD;
        c.p[2] = o.z + nz * minD;
        const vn = c.v[0] * nx + c.v[2] * nz;
        if (vn < 0) {
          c.v[0] -= 1.3 * vn * nx;
          c.v[2] -= 1.3 * vn * nz;
        }
      }
    }

    const support = supportHalfHeight(c.q, c.half, c.scale);
    const bottom = c.p[1] - support;
    let onGround = false;
    if (bottom <= groundY + 1e-4) {
      c.p[1] += groundY - bottom;
      onGround = true;
      if (c.v[1] < 0) {
        c.v[1] = -c.v[1] * tuning.restitution;
        if (c.v[1] < 0.12) c.v[1] = 0;
      }
      const fk = Math.max(0, 1 - tuning.groundFriction * dt);
      c.v[0] *= fk;
      c.v[2] *= fk;
      const ak = Math.max(0, 1 - tuning.angularGroundDamping * dt);
      c.w[0] *= ak;
      c.w[1] *= ak;
      c.w[2] *= ak;
    }
    const speed = Math.hypot(c.v[0], c.v[1], c.v[2]);
    const spin = Math.hypot(c.w[0], c.w[1], c.w[2]);
    if (onGround && speed < tuning.settleSpeed && spin < tuning.settleSpin) {
      c.restTime += dt;
      if (c.restTime >= tuning.settleTime) {
        c.settled = true;
        c.v = [0, 0, 0];
        c.w = [0, 0, 0];
      }
    } else {
      c.restTime = 0;
    }
  } else {
    c.settledAge += dt;
  }

  const shrinkStart = c.settled ? Math.min(tuning.maxLife, c.age - c.settledAge + tuning.holdAfterSettle) : tuning.maxLife;
  if (c.age > shrinkStart) {
    const k = smoothstep01((c.age - shrinkStart) / tuning.shrinkDuration);
    const prevScale = c.scale;
    c.scale = 1 - k;
    // Keep shrinking chunks resting on the board rather than floating above it
    if (c.settled) c.p[1] -= supportHalfHeight(c.q, c.half, prevScale) - supportHalfHeight(c.q, c.half, c.scale);
    if (k >= 1) {
      c.scale = 0;
      c.done = true;
    }
  }
}

/** Fixed-step accumulator for a list of chunks; returns steps taken. */
export class ChunkSimulator {
  private acc = 0;
  private readonly maxStepsPerFrame: number;
  constructor(maxStepsPerFrame = 24) {
    this.maxStepsPerFrame = maxStepsPerFrame;
  }

  advance(chunks: ChunkState[], frameDt: number, groundY: number, obstacles: readonly CylinderObstacle[] = [], tuning: FractureTuning = DEFAULT_FRACTURE_TUNING): number {
    if (!(frameDt > 0) || !Number.isFinite(frameDt)) return 0;
    this.acc = Math.min(this.acc + frameDt, FRACTURE_STEP_SECONDS * this.maxStepsPerFrame);
    let steps = 0;
    while (this.acc >= FRACTURE_STEP_SECONDS) {
      for (const c of chunks) stepChunk(c, FRACTURE_STEP_SECONDS, groundY, obstacles, tuning);
      this.acc -= FRACTURE_STEP_SECONDS;
      steps++;
    }
    return steps;
  }

  reset(): void {
    this.acc = 0;
  }
}
