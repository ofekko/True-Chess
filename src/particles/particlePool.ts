/**
 * Fixed-capacity particle storage as a struct of typed arrays. Live particles are packed into
 * [0, count): spawning appends, killing swaps the last live particle into the freed slot, so the
 * hot loops never branch on dead slots and nothing is allocated after construction.
 */
export const GROUND_COLLIDE = 1;
/** Coarse marble grit: drawn as lit 3D shards near the camera, skipped by the dust cards. */
export const GRIT = 2;

export class ParticlePool {
  readonly capacity: number;
  count = 0;
  /** xyz per particle */
  readonly pos: Float32Array;
  readonly vel: Float32Array;
  readonly col: Float32Array;
  readonly age: Float32Array;
  readonly life: Float32Array;
  readonly size: Float32Array;
  readonly alpha: Float32Array;
  /** 0 = alpha-blended dust, 1 = additive glint (both drawn in one premultiplied pass) */
  readonly additive: Float32Array;
  readonly gravityScale: Float32Array;
  readonly dragLinear: Float32Array;
  readonly dragQuadratic: Float32Array;
  readonly bounce: Float32Array;
  readonly friction: Float32Array;
  readonly sizeCurve: Uint8Array;
  readonly alphaCurve: Uint8Array;
  readonly flags: Uint8Array;
  /** 0..1 per particle: picks the card's atlas frame, start angle, spin and glint facet. */
  readonly seed: Float32Array;

  constructor(capacity: number) {
    if (!(capacity > 0) || !Number.isInteger(capacity)) throw new RangeError('capacity must be a positive integer');
    this.capacity = capacity;
    this.pos = new Float32Array(capacity * 3);
    this.vel = new Float32Array(capacity * 3);
    this.col = new Float32Array(capacity * 3);
    this.age = new Float32Array(capacity);
    this.life = new Float32Array(capacity);
    this.size = new Float32Array(capacity);
    this.alpha = new Float32Array(capacity);
    this.additive = new Float32Array(capacity);
    this.gravityScale = new Float32Array(capacity);
    this.dragLinear = new Float32Array(capacity);
    this.dragQuadratic = new Float32Array(capacity);
    this.bounce = new Float32Array(capacity);
    this.friction = new Float32Array(capacity);
    this.sizeCurve = new Uint8Array(capacity);
    this.alphaCurve = new Uint8Array(capacity);
    this.flags = new Uint8Array(capacity);
    this.seed = new Float32Array(capacity);
  }

  get isFull(): boolean {
    return this.count >= this.capacity;
  }

  /** Index of a fresh slot (age 0), or -1 when the pool is full. Callers fill every field they use. */
  spawn(): number {
    if (this.count >= this.capacity) return -1;
    const i = this.count++;
    this.age[i] = 0;
    return i;
  }

  kill(i: number): void {
    const last = this.count - 1;
    if (i < 0 || i > last) return;
    if (i !== last) this.copy(last, i);
    this.count = last;
  }

  clear(): void {
    this.count = 0;
  }

  /** Normalised age 0..1 of particle i. */
  t(i: number): number {
    const l = this.life[i];
    return l > 0 ? Math.min(1, this.age[i] / l) : 1;
  }

  private copy(from: number, to: number): void {
    const f3 = from * 3;
    const t3 = to * 3;
    for (let k = 0; k < 3; k++) {
      this.pos[t3 + k] = this.pos[f3 + k];
      this.vel[t3 + k] = this.vel[f3 + k];
      this.col[t3 + k] = this.col[f3 + k];
    }
    this.age[to] = this.age[from];
    this.life[to] = this.life[from];
    this.size[to] = this.size[from];
    this.alpha[to] = this.alpha[from];
    this.additive[to] = this.additive[from];
    this.gravityScale[to] = this.gravityScale[from];
    this.dragLinear[to] = this.dragLinear[from];
    this.dragQuadratic[to] = this.dragQuadratic[from];
    this.bounce[to] = this.bounce[from];
    this.friction[to] = this.friction[from];
    this.sizeCurve[to] = this.sizeCurve[from];
    this.alphaCurve[to] = this.alphaCurve[from];
    this.flags[to] = this.flags[from];
    this.seed[to] = this.seed[from];
  }
}
