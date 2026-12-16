/**
 * Fixed-step particle integrator (same 1/240 s step as src/motion). Semi-implicit Euler with
 * gravity, implicit linear + quadratic air drag (unconditionally stable for small, light dust),
 * a ground plane with restitution and Coulomb-like sliding friction, and age-based expiry.
 */
import { GROUND_COLLIDE, type ParticlePool } from './particlePool.ts';

export interface ParticleEnvironment {
  /** Acceleration along +Y in scene units/s^2 (negative pulls down). */
  gravityY: number;
  /** Ground plane height for particles flagged GROUND_COLLIDE. */
  groundY: number;
  /** Vertical speed under which a bounce is absorbed (particle comes to rest on the ground). */
  restSpeed: number;
}

export function integrateParticles(pool: ParticlePool, h: number, env: ParticleEnvironment): void {
  const { pos, vel } = pool;
  for (let i = pool.count - 1; i >= 0; i--) {
    const age = pool.age[i] + h;
    if (age >= pool.life[i]) {
      pool.kill(i);
      continue;
    }
    pool.age[i] = age;
    const i3 = i * 3;
    let vx = vel[i3];
    let vy = vel[i3 + 1] + env.gravityY * pool.gravityScale[i] * h;
    let vz = vel[i3 + 2];
    const speed = Math.sqrt(vx * vx + vy * vy + vz * vz);
    const damp = 1 / (1 + (pool.dragLinear[i] + pool.dragQuadratic[i] * speed) * h);
    vx *= damp;
    vy *= damp;
    vz *= damp;
    const px = pos[i3] + vx * h;
    let py = pos[i3 + 1] + vy * h;
    const pz = pos[i3 + 2] + vz * h;
    if ((pool.flags[i] & GROUND_COLLIDE) !== 0 && py <= env.groundY) {
      py = env.groundY;
      if (vy < 0) {
        vy = -vy * pool.bounce[i];
        if (vy < env.restSpeed) vy = 0;
      }
      const slide = 1 / (1 + pool.friction[i] * h);
      vx *= slide;
      vz *= slide;
    }
    pos[i3] = px;
    pos[i3 + 1] = py;
    pos[i3 + 2] = pz;
    vel[i3] = vx;
    vel[i3 + 1] = vy;
    vel[i3 + 2] = vz;
  }
}
