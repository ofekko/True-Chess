/**
 * Size/opacity-over-life curves as small baked lookup tables, referenced by id from presets and
 * stored per particle as a Uint8 so renderers sample them without closures or allocation.
 */
export const CURVE = {
  constant: 0,
  fadeOut: 1,
  fadeInOut: 2,
  glint: 3,
  grow: 4,
  shrink: 5,
  gather: 6,
  puff: 7,
  /** Smoke card: starts small and keeps billowing out as it thins. */
  billow: 8,
  /** Smoke card opacity: quick bloom, long thinning tail. */
  smoke: 9,
} as const;
export type CurveId = (typeof CURVE)[keyof typeof CURVE];

const LUT_SIZE = 32;
type Keys = ReadonlyArray<readonly [number, number]>;

// Keyframes (t, value) with smoothstep between keys
const CURVE_KEYS: Record<CurveId, Keys> = {
  [CURVE.constant]: [[0, 1], [1, 1]],
  [CURVE.fadeOut]: [[0, 1], [0.55, 0.7], [1, 0]],
  [CURVE.fadeInOut]: [[0, 0], [0.18, 1], [0.6, 0.65], [1, 0]],
  [CURVE.glint]: [[0, 0], [0.08, 1], [0.3, 0.45], [1, 0]],
  [CURVE.grow]: [[0, 0.7], [1, 1.6]],
  [CURVE.shrink]: [[0, 1], [1, 0.35]],
  [CURVE.gather]: [[0, 0], [0.7, 0.85], [0.9, 1], [1, 0]],
  [CURVE.puff]: [[0, 0.55], [0.25, 1.15], [1, 1.9]],
  [CURVE.billow]: [[0, 0.45], [0.3, 1.2], [1, 2.3]],
  [CURVE.smoke]: [[0, 0], [0.08, 1], [0.45, 0.62], [1, 0]],
};

function bake(keys: Keys): Float32Array {
  const out = new Float32Array(LUT_SIZE + 1);
  for (let s = 0; s <= LUT_SIZE; s++) {
    const t = s / LUT_SIZE;
    let k = 0;
    while (k < keys.length - 2 && t > keys[k + 1][0]) k++;
    const [t0, v0] = keys[k];
    const [t1, v1] = keys[Math.min(k + 1, keys.length - 1)];
    const u = t1 > t0 ? Math.min(1, Math.max(0, (t - t0) / (t1 - t0))) : 1;
    const e = u * u * (3 - 2 * u);
    out[s] = v0 + (v1 - v0) * e;
  }
  return out;
}

const LUTS: Float32Array[] = Object.keys(CURVE_KEYS)
  .map(Number)
  .sort((a, b) => a - b)
  .map((id) => bake(CURVE_KEYS[id as CurveId]));

/** Curve value at normalised age t (0..1), linearly interpolated between LUT samples. */
export function sampleCurve(id: number, t: number): number {
  const lut = LUTS[id] ?? LUTS[0];
  const x = (t <= 0 ? 0 : t >= 1 ? 1 : t) * LUT_SIZE;
  const i = Math.floor(x);
  if (i >= LUT_SIZE) return lut[LUT_SIZE];
  const f = x - i;
  return lut[i] + (lut[i + 1] - lut[i]) * f;
}
