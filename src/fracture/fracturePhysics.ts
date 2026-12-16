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
  /** Fan around the hit direction: radial share (0..1) and random jitter, clamped to ±maxFan (rad). */
  radialFanShare: number;
  fanJitter: number;
  maxFan: number;
  /** Chunk size (bbox diagonal, m) that gets exactly the nominal speed; smaller chunks fly faster. */
  referenceChunkSize: number;
  sizeSpeedExponent: number;
  sizeSpeedMin: number;
  sizeSpeedMax: number;
  /** Hard cap on horizontal launch speed (m/s) so tiny chips near the impact stay on or near the board. */
  maxLaunchSpeed: number;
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
  /** Half extent (m) of the board surface around the origin; past it there is no floor and chunks drop. */
  groundHalfExtent: number;
  /** How far below the board a dropped chunk falls before it shrinks out (m). */
  dropDepth: number;
}

export const DEFAULT_FRACTURE_TUNING: FractureTuning = {
  gravity: 9.8,
  impactSpeed: 1.05,
  baseSpeed: 0.85,
  falloffDistance: 0.16,
  radialFanShare: 0.6,
  fanJitter: (32 * Math.PI) / 180,
  maxFan: (40 * Math.PI) / 180,
  referenceChunkSize: 0.09,
  sizeSpeedExponent: 0.4,
  sizeSpeedMin: 0.75,
  sizeSpeedMax: 1.3,
  maxLaunchSpeed: 2.1,
  liftMin: 0.6,
  liftMax: 1.15,
  spinMax: 12,
  restitution: 0.38,
  groundFriction: 2.4,
  angularGroundDamping: 5,
  settleSpeed: 0.05,
  settleSpin: 0.6,
  settleTime: 0.12,
  holdAfterSettle: 0.8,
  maxLife: 3.4,
  shrinkDuration: 0.5,
  groundHalfExtent: 1.42,
  dropDepth: 0.25,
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
  /** Compact sample of real extreme vertices (world-scaled around chunk center) for exact ground contact. */
  supportVertices?: Float32Array;
  /** Persistent chunks (e.g. checkmate King) remain settled on the board instead of shrinking out. */
  persistent?: boolean;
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
  /** Chunk size (bounding-box diagonal, m); smaller chunks are thrown faster. */
  size?: number;
  /** Optional multiplier on launch speed & lift (e.g. gentler collapse for fallen checkmate King). */
  launchScale?: number;
}

function wrapAngle(a: number): number {
  return Math.atan2(Math.sin(a), Math.cos(a));
}

/** Speed multiplier from chunk size: (reference / size)^exponent, clamped. */
export function sizeSpeedFactor(size: number | undefined, tuning: FractureTuning = DEFAULT_FRACTURE_TUNING): number {
  if (!(size && size > 0)) return 1;
  const f = Math.pow(tuning.referenceChunkSize / size, tuning.sizeSpeedExponent);
  return Math.min(tuning.sizeSpeedMax, Math.max(tuning.sizeSpeedMin, f));
}

/**
 * Initial linear + angular velocity of one chunk: a backward spray along the hit direction, fanned up to
 * ±maxFan (partly by the chunk's side of the impact, partly random), speed falling off with distance from
 * the impact and rising for small chunks, with some lift and spin.
 */
export function launchChunk(input: LaunchInput, rng: () => number, tuning: FractureTuning = DEFAULT_FRACTURE_TUNING): { v: Vec3; w: Vec3 } {
  const dl = Math.hypot(input.direction[0], input.direction[1]) || 1;
  const dx = input.direction[0] / dl;
  const dz = input.direction[1] / dl;
  const rx = input.center[0] - input.impact[0];
  const ry = input.center[1] - input.impact[1];
  const rz = input.center[2] - input.impact[2];
  const dist = Math.hypot(rx, ry, rz);
  const rh = Math.hypot(rx, rz);
  const baseAngle = Math.atan2(dx, dz);
  const radialOffset = rh > 1e-6 ? wrapAngle(Math.atan2(rx, rz) - baseAngle) : 0;
  const fan = Math.max(
    -tuning.maxFan,
    Math.min(tuning.maxFan, radialOffset * tuning.radialFanShare + (rng() * 2 - 1) * tuning.fanJitter)
  );
  const ux = Math.sin(baseAngle + fan);
  const uz = Math.cos(baseAngle + fan);
  const falloff = Math.exp(-dist / Math.max(1e-4, tuning.falloffDistance));
  const speed = Math.min(
    tuning.maxLaunchSpeed,
    (tuning.baseSpeed + tuning.impactSpeed * falloff) * sizeSpeedFactor(input.size, tuning) * (0.85 + 0.3 * rng())
  );
  const lift = (tuning.liftMin + (tuning.liftMax - tuning.liftMin) * rng()) * (0.6 + 0.4 * falloff);
  // Random spin axis, magnitude grows with the hit strength
  let ax = rng() * 2 - 1;
  let ay = rng() * 2 - 1;
  let az = rng() * 2 - 1;
  const al = Math.hypot(ax, ay, az) || 1;
  ax /= al;
  ay /= al;
  az /= al;
  const spin = tuning.spinMax * (0.3 + 0.7 * rng()) * (0.5 + 0.5 * falloff);
  const ls = input.launchScale !== undefined ? input.launchScale : 1;
  return { v: [ux * speed * ls, lift * ls, uz * speed * ls], w: [ax * spin * ls, ay * spin * ls, az * spin * ls] };
}

export function createChunkState(
  center: Vec3,
  half: Vec3,
  q: Quat,
  launch: { v: Vec3; w: Vec3 },
  opts?: { supportVertices?: Float32Array; persistent?: boolean }
): ChunkState {
  return {
    p: [...center],
    v: [...launch.v],
    q: [...q],
    w: [...launch.w],
    half: [...half],
    supportVertices: opts?.supportVertices,
    persistent: opts?.persistent,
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

/** Exact downward distance from chunk center to its lowest rotated vertex (falls back to OBB if no vertices). */
export function supportBottomOffset(q: Quat, half: Vec3, supportVertices?: Float32Array, scale = 1): number {
  if (!supportVertices || supportVertices.length < 3) {
    return supportHalfHeight(q, half, scale);
  }
  const [x, y, z, w] = q;
  const r10 = 2 * (x * y + w * z);
  const r11 = 1 - 2 * (x * x + z * z);
  const r12 = 2 * (y * z - w * x);
  let minY = Infinity;
  for (let i = 0; i < supportVertices.length; i += 3) {
    const vy = r10 * supportVertices[i] + r11 * supportVertices[i + 1] + r12 * supportVertices[i + 2];
    if (vy < minY) minY = vy;
  }
  return Math.max(0, -minY * scale);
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

    const support = supportBottomOffset(c.q, c.half, c.supportVertices, c.scale);
    const bottom = c.p[1] - support;
    let onGround = false;
    // Past the board's edge: temporary chunks drop and shrink out; persistent chunks (checkmate King) settle on the altar/floor.
    const overBoard = Math.abs(c.p[0]) <= tuning.groundHalfExtent && Math.abs(c.p[2]) <= tuning.groundHalfExtent;
    const localGroundY = overBoard
      ? groundY
      : c.persistent
      ? Math.abs(c.p[0]) <= 2.2 && Math.abs(c.p[2]) <= 2.1
        ? 0.72
        : 0.0
      : groundY;
    const hasSurface = overBoard || Boolean(c.persistent);
    if (!hasSurface && c.p[1] < groundY - tuning.dropDepth) c.age = Math.max(c.age, tuning.maxLife);
    if (hasSurface && bottom <= localGroundY + 1e-4) {
      c.p[1] += localGroundY - bottom;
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

  if (!c.persistent) {
    const shrinkStart = c.settled ? Math.min(tuning.maxLife, c.age - c.settledAge + tuning.holdAfterSettle) : tuning.maxLife;
    if (c.age > shrinkStart) {
      const k = smoothstep01((c.age - shrinkStart) / tuning.shrinkDuration);
      const prevScale = c.scale;
      c.scale = 1 - k;
      // Keep shrinking chunks resting on the board rather than floating above it
      if (c.settled) {
        c.p[1] -=
          supportBottomOffset(c.q, c.half, c.supportVertices, prevScale) -
          supportBottomOffset(c.q, c.half, c.supportVertices, c.scale);
      }
      if (k >= 1) {
        c.scale = 0;
        c.done = true;
      }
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
