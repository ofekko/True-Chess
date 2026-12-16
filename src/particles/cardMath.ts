/**
 * Pure maths for the lit dust cards, grit LOD and light shaft. The world shaders mirror these
 * formulas (same hash constants), so the unit tests here pin the GPU behaviour too.
 */
import type { ParticleQuality } from './adaptiveDensity.ts';

export const ATLAS_COLS = 5;
export const ATLAS_ROWS = 3;
export const ATLAS_FRAMES = ATLAS_COLS * ATLAS_ROWS;

/** Card quads are drawn this much larger than a particle's size: the puff fills ~60% of its atlas cell. */
export const CARD_SIZE_SCALE = 1.7;
/** Largest on-screen card, as a fraction of the drawing-buffer height (bounds overdraw near the camera). */
export const CARD_MAX_SCREEN_FRACTION = 0.28;

const fract = (x: number) => x - Math.floor(x);

/** Atlas frame 0..14 for a particle's seed (0..1). */
export function atlasFrame(seed: number): number {
  return Math.min(ATLAS_FRAMES - 1, Math.floor(fract(seed * 7.919) * ATLAS_FRAMES));
}

/** UV rectangle [u0, v0, du, dv] of a frame; frame 0 is the top-left cell (textures are flipY). */
export function atlasFrameUv(frame: number): [number, number, number, number] {
  const col = frame % ATLAS_COLS;
  const row = Math.floor(frame / ATLAS_COLS);
  const du = 1 / ATLAS_COLS;
  const dv = 1 / ATLAS_ROWS;
  return [col * du, 1 - (row + 1) * dv, du, dv];
}

/** Signed slow spin (rad/s): 0.15..0.7 in magnitude, either direction. */
export function cardSpin(seed: number): number {
  const s = fract(seed * 13.37);
  const mag = 0.15 + 0.55 * fract(seed * 31.71);
  return s < 0.5 ? -mag : mag;
}

/** Card rotation (rad) at a particle age in seconds: a random start angle plus the slow spin. */
export function cardRotation(seed: number, age: number): number {
  return seed * Math.PI * 2 + cardSpin(seed) * age;
}

/** On-screen card size in px, capped to bound overdraw. */
export function cardScreenPx(size: number, pxPerUnitAt1m: number, viewDist: number, viewportH: number): number {
  const px = (size * CARD_SIZE_SCALE * pxPerUnitAt1m) / Math.max(0.05, viewDist);
  return Math.min(px, viewportH * CARD_MAX_SCREEN_FRACTION);
}

/**
 * Card lighting from the key light: a sphere-ish pseudo normal from the card position (cx, cy in
 * -1..1, view space) dotted with the light direction (view space, unit), wrapped so the shadowed
 * side still gets some light through the dust. Returns 0..1 key contribution.
 */
export function cardKeyLight(cx: number, cy: number, lx: number, ly: number, lz: number, wrap = 0.45): number {
  const r2 = Math.min(1, cx * cx + cy * cy);
  let nx = cx * 0.85, ny = cy * 0.85, nz = Math.sqrt(Math.max(0, 1 - r2 * 0.72));
  const nl = Math.hypot(nx, ny, nz) || 1;
  nx /= nl; ny /= nl; nz /= nl;
  const d = nx * lx + ny * ly + nz * lz;
  return Math.min(1, Math.max(0, (d + wrap) / (1 + wrap)));
}

/** Random unit facet normal for a glint from its seed (uniform on the sphere). */
export function glintFacet(seed: number): [number, number, number] {
  const z = fract(seed * 91.17) * 2 - 1;
  const a = fract(seed * 47.53) * Math.PI * 2;
  const r = Math.sqrt(Math.max(0, 1 - z * z));
  return [r * Math.cos(a), z, r * Math.sin(a)];
}

/**
 * Specular flash of a glint facet: Blinn-Phong half-vector term against the key light (l, toward
 * the light) and view direction (v, toward the eye), both unit. Facets facing away flash 0.
 */
export function glintFlash(n: readonly number[], l: readonly number[], v: readonly number[], shininess = 60): number {
  let hx = l[0] + v[0], hy = l[1] + v[1], hz = l[2] + v[2];
  const hl = Math.hypot(hx, hy, hz) || 1;
  hx /= hl; hy /= hl; hz /= hl;
  const ndl = n[0] * l[0] + n[1] * l[1] + n[2] * l[2];
  if (ndl <= 0) return 0;
  const ndh = Math.max(0, n[0] * hx + n[1] * hy + n[2] * hz);
  return Math.pow(ndh, shininess);
}

/** Grit LOD: 3D shards within near metres of the camera (scaled down over the last 25%), none beyond. */
export const GRIT_LOD_NEAR = 1.9;
export function gritLodScale(viewDist: number, near = GRIT_LOD_NEAR): number {
  if (viewDist >= near) return 0;
  const edge = near * 0.75;
  return viewDist <= edge ? 1 : 1 - (viewDist - edge) / (near - edge);
}

/** Grit is part of the Full and Subtle looks; Off and the 'off' mode draw none. */
export function gritEnabled(quality: ParticleQuality, mode: 'normal' | 'minimal' | 'off'): boolean {
  return quality !== 'off' && mode !== 'off';
}

/** The capture light shaft only runs on Full in normal mode (not Subtle, Off or reduced motion). */
export function shaftEnabled(quality: ParticleQuality, mode: 'normal' | 'minimal' | 'off'): boolean {
  return quality === 'full' && mode === 'normal';
}

export const SHAFT_FADE_IN = 0.16;
export const SHAFT_HOLD = 0.35;
export const SHAFT_FADE_OUT = 1.5;
export const SHAFT_DURATION = SHAFT_FADE_IN + SHAFT_HOLD + SHAFT_FADE_OUT;

/** Shaft intensity envelope 0..1 at t seconds after the capture: quick ease-in, hold, long ease-out. */
export function shaftEnvelope(t: number): number {
  if (t <= 0 || t >= SHAFT_DURATION) return 0;
  if (t < SHAFT_FADE_IN) { const u = t / SHAFT_FADE_IN; return u * u * (3 - 2 * u); }
  if (t < SHAFT_FADE_IN + SHAFT_HOLD) return 1;
  const u = 1 - (t - SHAFT_FADE_IN - SHAFT_HOLD) / SHAFT_FADE_OUT;
  return u * u * (3 - 2 * u);
}

/** Soft-particle fade: 0 where the card touches the surface behind it, 1 once 'softness' metres clear. */
export function softFade(sceneDist: number, fragDist: number, softness: number): number {
  const u = Math.min(1, Math.max(0, (sceneDist - fragDist) / Math.max(1e-4, softness)));
  return u * u * (3 - 2 * u);
}

/**
 * Allocation-free back-to-front order: 2-pass LSD radix sort of 16-bit depth keys (larger = further,
 * drawn first). keys[0..n) are read; order[0..n) receives particle indices; tmp and counts are scratch.
 */
export function sortBackToFront(keys: Uint16Array, n: number, order: Uint16Array, tmp: Uint16Array, counts: Uint32Array): void {
  for (let i = 0; i < n; i++) tmp[i] = i;
  // Pass 1: low byte (descending)
  counts.fill(0);
  for (let i = 0; i < n; i++) counts[255 - (keys[i] & 255)]++;
  for (let b = 1; b < 256; b++) counts[b] += counts[b - 1];
  for (let i = n - 1; i >= 0; i--) { const idx = tmp[i]; order[--counts[255 - (keys[idx] & 255)]] = idx; }
  // Pass 2: high byte (descending), stable
  counts.fill(0);
  for (let i = 0; i < n; i++) counts[255 - (keys[order[i]] >> 8)]++;
  for (let b = 1; b < 256; b++) counts[b] += counts[b - 1];
  for (let i = n - 1; i >= 0; i--) { const idx = order[i]; tmp[--counts[255 - (keys[idx] >> 8)]] = idx; }
  for (let i = 0; i < n; i++) order[i] = tmp[i];
}
