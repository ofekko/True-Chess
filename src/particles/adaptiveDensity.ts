/**
 * Measured-frame-time density control. An exponential moving average of real frame time scales how
 * many particles every emitter spawns: it backs off quickly when frames run over budget and recovers
 * slowly when there is headroom, so effects thin out on slow devices instead of causing hitches.
 */
export type ParticleQuality = 'full' | 'subtle' | 'off';

export const QUALITY_SCALE: Record<ParticleQuality, number> = { full: 1, subtle: 0.4, off: 0 };

export interface AdaptiveDensityOptions {
  /** Frame time (ms) above which density backs off (default ~55 fps). */
  budgetMs?: number;
  /** Frame time (ms) below which density recovers (default ~70 fps). */
  recoverMs?: number;
  minScale?: number;
  /** EMA smoothing per sample (0..1). */
  smoothing?: number;
  backoff?: number;
  recoverStep?: number;
}

export class AdaptiveDensity {
  scale = 1;
  emaMs: number;
  readonly budgetMs: number;
  readonly recoverMs: number;
  readonly minScale: number;
  private readonly smoothing: number;
  private readonly backoff: number;
  private readonly recoverStep: number;

  constructor(opts: AdaptiveDensityOptions = {}) {
    this.budgetMs = opts.budgetMs ?? 18;
    this.recoverMs = opts.recoverMs ?? 14.5;
    this.minScale = opts.minScale ?? 0.2;
    this.smoothing = opts.smoothing ?? 0.08;
    this.backoff = opts.backoff ?? 0.96;
    this.recoverStep = opts.recoverStep ?? 0.004;
    this.emaMs = this.recoverMs;
  }

  /** Feed one real frame's duration in seconds. Ignores stalls (tab switches, breakpoints). */
  sample(frameSeconds: number): number {
    const ms = frameSeconds * 1000;
    if (!(ms > 0) || ms > 250) return this.scale;
    this.emaMs += (ms - this.emaMs) * this.smoothing;
    if (this.emaMs > this.budgetMs) this.scale = Math.max(this.minScale, this.scale * this.backoff);
    else if (this.emaMs < this.recoverMs) this.scale = Math.min(1, this.scale + this.recoverStep);
    return this.scale;
  }

  reset(): void {
    this.scale = 1;
    this.emaMs = this.recoverMs;
  }
}

export function normalizeParticleQuality(value: unknown): ParticleQuality {
  return value === 'full' || value === 'subtle' || value === 'off' ? value : 'full';
}
