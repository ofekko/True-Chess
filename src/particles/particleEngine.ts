/**
 * The shared particle core: one pool, a seeded RNG, a fixed-step clock and adaptive density.
 * World (three.js) and UI (2D canvas) renderers each own an engine and only read its arrays.
 */
import { FixedStepClock, MOTION_STEP_SECONDS } from '../motion/springs.ts';
import { createSeededRng } from '../fracture/fracturePhysics.ts';
import { GROUND_COLLIDE, GRIT, ParticlePool } from './particlePool.ts';
import { integrateParticles, type ParticleEnvironment } from './integrator.ts';
import { AdaptiveDensity, QUALITY_SCALE, type AdaptiveDensityOptions, type ParticleQuality } from './adaptiveDensity.ts';
import type { EmitterPreset } from './presets.ts';

export const PARTICLE_STEP_SECONDS = MOTION_STEP_SECONDS;

/** Mutable per-call emit parameters. Callers keep one instance and overwrite it (no per-frame allocation). */
export interface EmitParams {
  /** Emit direction (cone axis / radial tilt); need not be normalised for 'radial' (its length is the tilt). */
  dirX: number;
  dirY: number;
  dirZ: number;
  /** Source colour for presets with colour kind 'input'. */
  r: number;
  g: number;
  b: number;
  /** Multiplies the burst count. */
  countScale: number;
  /** Multiplies particle speeds. */
  speedScale: number;
  /** Velocity of the emitting object (scaled by the preset's inheritVelocity). */
  velX: number;
  velY: number;
  velZ: number;
}

export function createEmitParams(): EmitParams {
  return { dirX: 0, dirY: 1, dirZ: 0, r: 1, g: 1, b: 1, countScale: 1, speedScale: 1, velX: 0, velY: 0, velZ: 0 };
}

export function resetEmitParams(p: EmitParams): EmitParams {
  p.dirX = 0; p.dirY = 1; p.dirZ = 0;
  p.r = 1; p.g = 1; p.b = 1;
  p.countScale = 1; p.speedScale = 1;
  p.velX = 0; p.velY = 0; p.velZ = 0;
  return p;
}

/** Turns a continuous rate into whole particles per frame, carrying the fraction. */
export class EmitterAccumulator {
  private acc = 0;
  take(ratePerSecond: number, dt: number): number {
    if (!(ratePerSecond > 0) || !(dt > 0)) return 0;
    this.acc += ratePerSecond * Math.min(dt, 0.1);
    const n = Math.floor(this.acc);
    this.acc -= n;
    return n;
  }
  reset(): void {
    this.acc = 0;
  }
}

export interface ParticleEngineOptions {
  capacity: number;
  env: ParticleEnvironment;
  seed?: number;
  density?: AdaptiveDensityOptions;
}

export class ParticleEngine {
  readonly pool: ParticlePool;
  readonly env: ParticleEnvironment;
  readonly density: AdaptiveDensity;
  quality: ParticleQuality = 'full';
  private readonly clock = new FixedStepClock(PARTICLE_STEP_SECONDS);
  private rng: () => number;
  /** Total particles ever spawned (diagnostics). */
  spawnedTotal = 0;
  /** Highest simultaneous live count (diagnostics). */
  peakAlive = 0;

  constructor(opts: ParticleEngineOptions) {
    this.pool = new ParticlePool(opts.capacity);
    this.env = opts.env;
    this.density = new AdaptiveDensity(opts.density);
    this.rng = createSeededRng(opts.seed ?? 1);
  }

  get alive(): number {
    return this.pool.count;
  }

  get idle(): boolean {
    return this.pool.count === 0;
  }

  /** Quality setting times measured-frame-time density. 0 means nothing is emitted. */
  get emissionScale(): number {
    return QUALITY_SCALE[this.quality] * this.density.scale;
  }

  setQuality(q: ParticleQuality): void {
    this.quality = q;
    if (q === 'off') this.clear();
  }

  reseed(seed: number): void {
    this.rng = createSeededRng(seed);
  }

  clear(): void {
    this.pool.clear();
    this.clock.reset();
  }

  /** Random float in [a, b) from the engine's seeded stream. */
  range(a: number, b: number): number {
    return a + (b - a) * this.rng();
  }

  /** Density-scaled burst size with stochastic rounding (so Subtle still fires sparse bursts). */
  burstCount(preset: EmitterPreset, countScale = 1): number {
    const raw = this.range(preset.burst[0], preset.burst[1] + 1) * countScale * this.emissionScale;
    const whole = Math.floor(raw);
    return whole + (this.rng() < raw - whole ? 1 : 0);
  }

  /** Density-scaled continuous emission for this frame. */
  rateCount(acc: EmitterAccumulator, preset: EmitterPreset, dt: number, rateScale = 1): number {
    return acc.take(preset.rate * rateScale * this.emissionScale, dt);
  }

  /**
   * Spawns particles from a preset at (ox, oy, oz). count defaults to a density-scaled burst.
   * Returns how many were spawned (fewer when the pool is full).
   */
  emit(preset: EmitterPreset, ox: number, oy: number, oz: number, p: EmitParams, count?: number): number {
    const n = count ?? this.burstCount(preset, p.countScale);
    if (n <= 0) return 0;
    const pool = this.pool;
    const rng = this.rng;
    // Cone basis around the emit direction
    let ax = p.dirX, ay = p.dirY, az = p.dirZ;
    const al = Math.hypot(ax, ay, az);
    if (al < 1e-9) { ax = 0; ay = 1; az = 0; } else { ax /= al; ay /= al; az /= al; }
    // Any vector not parallel to the axis -> orthonormal (ux, uy, uz), (wx, wy, wz)
    const hx = Math.abs(ax) < 0.9 ? 1 : 0, hy = hx ? 0 : 1;
    let ux = ay * 0 - az * hy, uy = az * hx - ax * 0, uz = ax * hy - ay * hx;
    const ul = Math.hypot(ux, uy, uz) || 1;
    ux /= ul; uy /= ul; uz /= ul;
    const wx = ay * uz - az * uy, wy = az * ux - ax * uz, wz = ax * uy - ay * ux;
    const cosSpread = Math.cos(Math.min(Math.PI, Math.max(0, preset.spread)));

    let spawned = 0;
    for (let k = 0; k < n; k++) {
      const i = pool.spawn();
      if (i < 0) break;
      spawned++;
      const life = preset.life[0] + (preset.life[1] - preset.life[0]) * rng();
      // Spawn offset
      let sx = 0, sy = 0, sz = 0;
      if (preset.spawnRadius > 0) {
        if (preset.spawnPlane) {
          const ang = rng() * Math.PI * 2;
          const rr = preset.spawnRadius * (Math.sqrt(rng()) * (1 - preset.spawnOnEdge) + preset.spawnOnEdge);
          const c = Math.cos(ang) * rr, s = Math.sin(ang) * rr;
          if (preset.spawnPlane === 'xz') { sx = c; sz = s; } else { sx = c; sy = s; }
        } else {
          const z = rng() * 2 - 1;
          const ang = rng() * Math.PI * 2;
          const rxy = Math.sqrt(1 - z * z);
          const rr = preset.spawnRadius * (Math.cbrt(rng()) * (1 - preset.spawnOnEdge) + preset.spawnOnEdge);
          sx = rxy * Math.cos(ang) * rr; sy = z * rr; sz = rxy * Math.sin(ang) * rr;
        }
      }
      const i3 = i * 3;
      pool.pos[i3] = ox + sx;
      pool.pos[i3 + 1] = oy + sy;
      pool.pos[i3 + 2] = oz + sz;

      let vx = 0, vy = 0, vz = 0;
      if (preset.shape === 'converge') {
        // Arrive at the origin as life ends
        const inv = 1 / Math.max(1e-3, life * 0.92);
        vx = -sx * inv; vy = -sy * inv; vz = -sz * inv;
      } else {
        let dx: number, dy: number, dz: number;
        if (preset.shape === 'radial') {
          const sl = Math.hypot(sx, sy, sz);
          if (sl > 1e-9) { dx = sx / sl; dy = sy / sl; dz = sz / sl; } else { const a = rng() * Math.PI * 2; dx = Math.cos(a); dy = 0; dz = Math.sin(a); }
          dx += p.dirX; dy += p.dirY; dz += p.dirZ;
          const dl = Math.hypot(dx, dy, dz) || 1;
          dx /= dl; dy /= dl; dz /= dl;
        } else {
          const ct = 1 - rng() * (1 - cosSpread);
          const st = Math.sqrt(Math.max(0, 1 - ct * ct));
          const phi = rng() * Math.PI * 2;
          const cp = Math.cos(phi) * st, sp = Math.sin(phi) * st;
          dx = ax * ct + ux * cp + wx * sp;
          dy = ay * ct + uy * cp + wy * sp;
          dz = az * ct + uz * cp + wz * sp;
        }
        const speed = (preset.speed[0] + (preset.speed[1] - preset.speed[0]) * rng()) * p.speedScale;
        vx = dx * speed; vy = dy * speed; vz = dz * speed;
      }
      vx += p.velX * preset.inheritVelocity;
      vy += p.velY * preset.inheritVelocity;
      vz += p.velZ * preset.inheritVelocity;
      pool.vel[i3] = vx;
      pool.vel[i3 + 1] = vy;
      pool.vel[i3 + 2] = vz;

      let cr: number, cg: number, cb: number, jitter: number;
      const glint = preset.glintShare > 0 && rng() < preset.glintShare;
      if (glint) {
        [cr, cg, cb] = preset.glintColour;
        jitter = 0.05;
      } else if (preset.colour.kind === 'palette') {
        const pal = preset.colour.colours;
        [cr, cg, cb] = pal[Math.min(pal.length - 1, Math.floor(rng() * pal.length))];
        jitter = preset.colour.jitter;
      } else {
        cr = p.r; cg = p.g; cb = p.b;
        jitter = preset.colour.jitter;
      }
      const l = 1 + (rng() * 2 - 1) * jitter;
      pool.col[i3] = Math.min(1, cr * l);
      pool.col[i3 + 1] = Math.min(1, cg * l);
      pool.col[i3 + 2] = Math.min(1, cb * l);
      pool.additive[i] = glint ? 1 : 0;

      pool.life[i] = life;
      pool.size[i] = preset.size[0] + (preset.size[1] - preset.size[0]) * rng();
      pool.alpha[i] = preset.opacity[0] + (preset.opacity[1] - preset.opacity[0]) * rng();
      pool.sizeCurve[i] = preset.sizeCurve;
      pool.alphaCurve[i] = preset.opacityCurve;
      pool.gravityScale[i] = preset.gravityScale;
      pool.dragLinear[i] = preset.dragLinear;
      pool.dragQuadratic[i] = preset.dragQuadratic;
      pool.bounce[i] = preset.bounce;
      pool.friction[i] = preset.friction;
      pool.flags[i] = (preset.groundCollide ? GROUND_COLLIDE : 0) | (preset.grit ? GRIT : 0);
      pool.seed[i] = rng();
    }
    this.spawnedTotal += spawned;
    if (pool.count > this.peakAlive) this.peakAlive = pool.count;
    return spawned;
  }

  /** Advances the simulation by a real frame dt in fixed steps. Returns the number of steps run. */
  step(dt: number): number {
    if (this.pool.count === 0) {
      this.clock.reset();
      return 0;
    }
    const steps = this.clock.advance(dt);
    for (let s = 0; s < steps && this.pool.count > 0; s++) {
      integrateParticles(this.pool, PARTICLE_STEP_SECONDS, this.env);
    }
    return steps;
  }
}
