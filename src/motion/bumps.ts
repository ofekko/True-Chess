/**
 * Bump detection between a moving piece and resting pieces, plus the cooldown gate for the bump
 * sound. Pieces are vertical cylinders on the board (footprint radius + height). Detection is swept
 * over the mover's path since the last frame, so a fast move at 30 fps cannot tunnel through a
 * neighbour. Pure functions: the engine applies the resulting impulses to PieceMotion springs.
 */

export interface BumpBody {
  id: string;
  x: number;
  z: number;
  /** Footprint radius (m). */
  radius: number;
  /** Height above the board surface (m). */
  height: number;
}

export interface MoverSweep {
  id: string;
  prevX: number;
  prevZ: number;
  x: number;
  z: number;
  /** Height of the mover's base above the board surface (m); a vaulting knight clears pieces. */
  baseHeight: number;
  radius: number;
  /** Smoothed planar velocity of the mover (m/s). */
  vx: number;
  vz: number;
}

export interface BumpTuning {
  /** Extra proximity margin beyond touching footprints that still counts as a graze (m). */
  proximityMargin: number;
  /** Overlap (m) that counts as a full-strength contact. */
  fullOverlap: number;
  /** Approach speed (m/s) that counts as a full-strength hit. */
  fullSpeed: number;
  /** Fraction of the overlap a bumped piece yields while the contact lasts. */
  yieldFraction: number;
  /** Max continuous yield (m). */
  maxYield: number;
}

export const DEFAULT_BUMP_TUNING: BumpTuning = {
  proximityMargin: 0.012,
  fullOverlap: 0.05,
  fullSpeed: 0.7,
  yieldFraction: 0.55,
  maxYield: 0.03,
};

export interface BumpContact {
  otherId: string;
  /** Unit normal from mover toward the other piece. */
  nx: number;
  nz: number;
  /** Penetration depth of footprints incl. proximity margin (m, > 0). */
  overlap: number;
  /** Mover speed along the normal (m/s, >= 0). */
  approachSpeed: number;
  /** 0..1 */
  strength: number;
  /** Continuous yield the bumped piece should show this frame (m along the normal). */
  yieldDistance: number;
}

function closestPointOnSegment(ax: number, az: number, bx: number, bz: number, px: number, pz: number) {
  const dx = bx - ax;
  const dz = bz - az;
  const len2 = dx * dx + dz * dz;
  const t = len2 > 1e-12 ? Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / len2)) : 1;
  return { x: ax + dx * t, z: az + dz * t };
}

export function bumpStrength(overlap: number, approachSpeed: number, tuning: BumpTuning = DEFAULT_BUMP_TUNING): number {
  const o = Math.max(0, Math.min(1, overlap / tuning.fullOverlap));
  const v = Math.max(0, Math.min(1, approachSpeed / tuning.fullSpeed));
  // Speed dominates; depth decides how much of it lands (a light graze stays barely visible)
  return v * (0.25 + 0.75 * o);
}

/** Contacts between the mover's swept footprint this frame and every resting body. */
export function detectBumps(
  mover: MoverSweep,
  bodies: readonly BumpBody[],
  tuning: BumpTuning = DEFAULT_BUMP_TUNING
): BumpContact[] {
  const out: BumpContact[] = [];
  for (const b of bodies) {
    if (b.id === mover.id) continue;
    if (mover.baseHeight >= b.height) continue; // passing over the top
    const p = closestPointOnSegment(mover.prevX, mover.prevZ, mover.x, mover.z, b.x, b.z);
    let nx = b.x - p.x;
    let nz = b.z - p.z;
    const d = Math.hypot(nx, nz);
    const reach = mover.radius + b.radius + tuning.proximityMargin;
    if (d >= reach) continue;
    if (d > 1e-6) {
      nx /= d;
      nz /= d;
    } else {
      // Dead-centre: push sideways relative to travel
      const sp = Math.hypot(mover.vx, mover.vz) || 1;
      nx = -mover.vz / sp;
      nz = mover.vx / sp;
    }
    const overlap = reach - d;
    const approachSpeed = Math.max(0, mover.vx * nx + mover.vz * nz);
    // Current (end-of-frame) overlap drives the continuous yield; the swept one drives the impact
    const curD = Math.hypot(b.x - mover.x, b.z - mover.z);
    const curOverlap = Math.max(0, reach - curD);
    out.push({
      otherId: b.id,
      nx,
      nz,
      overlap,
      approachSpeed,
      strength: bumpStrength(overlap, approachSpeed, tuning),
      yieldDistance: Math.min(tuning.maxYield, curOverlap * tuning.yieldFraction),
    });
  }
  return out;
}

export interface BumpSoundTuning {
  /** Minimum strength that makes any sound. */
  threshold: number;
  /** Same mover/piece pair can't sound again within this window (s). */
  pairCooldown: number;
  /** No two bump sounds closer than this (s). */
  globalCooldown: number;
  /** Volume at threshold and at full strength. */
  minVolume: number;
  maxVolume: number;
}

export const DEFAULT_BUMP_SOUND_TUNING: BumpSoundTuning = {
  threshold: 0.12,
  pairCooldown: 0.6,
  globalCooldown: 0.09,
  minVolume: 0.12,
  maxVolume: 0.2,
};

/** Decides which bump impacts are audible. Time is in seconds of the caller's clock. */
export class BumpSoundGate {
  private lastGlobal = -Infinity;
  private readonly lastPair = new Map<string, number>();
  readonly tuning: BumpSoundTuning;
  constructor(tuning: BumpSoundTuning = DEFAULT_BUMP_SOUND_TUNING) {
    this.tuning = tuning;
  }

  /** Returns the volume to play at, or null when the impact should stay silent. */
  tryPlay(pairKey: string, strength: number, now: number): number | null {
    const t = this.tuning;
    if (!(strength >= t.threshold)) return null;
    if (now - this.lastGlobal < t.globalCooldown) return null;
    const last = this.lastPair.get(pairKey);
    if (last !== undefined && now - last < t.pairCooldown) return null;
    this.lastGlobal = now;
    this.lastPair.set(pairKey, now);
    const k = Math.min(1, (strength - t.threshold) / Math.max(1e-6, 1 - t.threshold));
    return t.minVolume + (t.maxVolume - t.minVolume) * k;
  }

  reset(): void {
    this.lastGlobal = -Infinity;
    this.lastPair.clear();
  }
}
