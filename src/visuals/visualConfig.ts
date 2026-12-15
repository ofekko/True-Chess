export interface LightingPalette {
  backgroundHex: number;
  fogHex: number;
  fogDensity: number;
  exposure: number;
  envIntensityGpu: number;
  envIntensitySoftware: number;
  hemiSkyHex: number;
  hemiGroundHex: number;
  hemiIntensity: number;
  keyColorHex: number;
  keyIntensity: number;
  rimColorHex: number;
  rimIntensity: number;
  southFillColorHex: number;
  southFillIntensity: number;
  shadowFrustumHalf: number;
  shadowBias: number;
  shadowNormalBias: number;
  shadowRadius: number;
}

export const CATHEDRAL_LIGHTING_PALETTE: LightingPalette = {
  backgroundHex: 0x05070e,
  fogHex: 0x070a12,
  fogDensity: 0.0155,
  exposure: 1.12,
  envIntensityGpu: 0.46,
  envIntensitySoftware: 0.30,
  hemiSkyHex: 0xb8cae8,
  hemiGroundHex: 0x1e1610,
  hemiIntensity: 0.40,
  keyColorHex: 0xffefd6,
  keyIntensity: 2.38,
  rimColorHex: 0x94beff,
  rimIntensity: 0.94,
  southFillColorHex: 0xffcb8c,
  southFillIntensity: 0.36,
  shadowFrustumHalf: 2.25,
  shadowBias: -0.00025,
  shadowNormalBias: 0.014,
  shadowRadius: 2.2
};

export interface PostProcessConfig {
  bloomThreshold: number;
  bloomStrength: number;
  bloomRadius: number;
  vignetteDarkness: number;
  vignetteOffset: number;
  grainAmount: number;
  contrast: number;
}

export const POST_PROCESS_CONFIG: PostProcessConfig = {
  bloomThreshold: 0.94,
  bloomStrength: 0.26,
  bloomRadius: 0.42,
  vignetteDarkness: 0.24,
  vignetteOffset: 0.88,
  grainAmount: 0.011,
  contrast: 1.04
};

export interface PbrBufferSet {
  size: number;
  albedo: Uint8Array<ArrayBuffer>;
  normal: Uint8Array<ArrayBuffer>;
  roughness: Uint8Array<ArrayBuffer>;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function clampByte(v: number): number {
  const n = Math.round(v * 255);
  return n < 0 ? 0 : n > 255 ? 255 : n;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / Math.max(1e-6, edge1 - edge0));
  return t * t * (3 - 2 * t);
}

function hash2Periodic(ix: number, iy: number, period: number, seed: number): number {
  const wx = ((ix % period) + period) % period;
  const wy = ((iy % period) + period) % period;
  const s = Math.sin(wx * 127.1 + wy * 311.7 + seed * 74.7) * 43758.5453123;
  return s - Math.floor(s);
}

export function tileableValueNoise(u: number, v: number, period: number, seed: number): number {
  const gx = u * period;
  const gy = v * period;
  const x0 = Math.floor(gx);
  const y0 = Math.floor(gy);
  const fx = gx - x0;
  const fy = gy - y0;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);

  const n00 = hash2Periodic(x0, y0, period, seed);
  const n10 = hash2Periodic(x0 + 1, y0, period, seed);
  const n01 = hash2Periodic(x0, y0 + 1, period, seed);
  const n11 = hash2Periodic(x0 + 1, y0 + 1, period, seed);

  const nx0 = n00 + (n10 - n00) * sx;
  const nx1 = n01 + (n11 - n01) * sx;
  return nx0 + (nx1 - nx0) * sy;
}

export function tileableFbm(
  u: number,
  v: number,
  basePeriod: number,
  octaves: number,
  seed: number
): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let period = basePeriod;
  for (let i = 0; i < octaves; i++) {
    sum += amp * tileableValueNoise(u, v, period, seed + i * 13.7);
    norm += amp;
    amp *= 0.5;
    period *= 2;
  }
  return norm > 0 ? sum / norm : 0;
}

export type StoneMaterialKind =
  | 'white-marble'
  | 'black-obsidian'
  | 'white-tile'
  | 'black-tile'
  | 'gilded-gold'
  | 'forged-steel';

/**
 * Generates seamlessly tileable RGBA albedo, tangent-space normal, and roughness buffers
 * for sculpted chess piece materials, board squares, and metalwork.
 */
export function generateStonePbrBuffers(
  kind: StoneMaterialKind,
  size = 256
): PbrBufferSet {
  const pixelCount = size * size;
  const albedo = new Uint8Array(new ArrayBuffer(pixelCount * 4));
  const normal = new Uint8Array(new ArrayBuffer(pixelCount * 4));
  const roughness = new Uint8Array(new ArrayBuffer(pixelCount * 4));
  const heightField = new Float32Array(pixelCount);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = y * size + x;
      const p4 = idx * 4;

      let r = 0.8;
      let g = 0.8;
      let b = 0.8;
      let rough = 0.35;
      let h = 0.5;

      if (kind === 'white-marble' || kind === 'white-tile') {
        const isTile = kind === 'white-tile';
        const warpX = tileableFbm(u, v, 3, 3, 1.9) * 0.48;
        const warpY = tileableFbm(u + 0.31, v + 0.17, 3, 3, 4.3) * 0.48;
        const phase = (u * 2.0 + v * 1.0) * Math.PI * 2.0 + warpX * 7.2 + warpY * 3.1;
        const veinRaw = 1.0 - Math.abs(Math.sin(phase));
        const primaryVein = Math.pow(veinRaw, isTile ? 5.5 : 4.2);
        const fineVeinRaw =
          1.0 - Math.abs(Math.sin((u * 4.0 - v * 3.0) * Math.PI * 2.0 + warpY * 9.5));
        const fineVein = Math.pow(fineVeinRaw, 7.0);
        const grain = tileableFbm(u, v, 16, 3, 9.1);
        const pores = tileableValueNoise(u, v, 48, 17.3);

        // Warm aged Carrara alabaster palette
        const baseR = isTile ? 0.86 : 0.88;
        const baseG = isTile ? 0.83 : 0.85;
        const baseB = isTile ? 0.77 : 0.79;

        const cloudMix = (grain - 0.5) * 0.08;
        r = baseR + cloudMix;
        g = baseG + cloudMix * 0.92;
        b = baseB + cloudMix * 0.82;

        // Subtle warm charcoal-taupe marble veins
        const veinStrength = primaryVein * 0.24 + fineVein * 0.16;
        r = lerp(r, 0.47, veinStrength);
        g = lerp(g, 0.44, veinStrength);
        b = lerp(b, 0.40, veinStrength);

        // Micro-chisel / polished stone pore height & roughness
        h = isTile
          ? 0.54 - veinStrength * 0.06 + (grain - 0.5) * 0.05 + (pores - 0.5) * 0.04
          : 0.56 - veinStrength * 0.22 + (grain - 0.5) * 0.18 + (pores - 0.5) * 0.12;

        if (isTile) {
          // Subtle chamfered stone edge bevel along tile borders
          const edgeDist = Math.min(u, 1 - u, v, 1 - v);
          const edgeBevel = 1.0 - smoothstep(0.012, 0.045, edgeDist);
          h -= edgeBevel * 0.62;
          r *= 1.0 - edgeBevel * 0.22;
          g *= 1.0 - edgeBevel * 0.22;
          b *= 1.0 - edgeBevel * 0.22;
          rough = clamp01(0.22 + veinStrength * 0.12 + (1.0 - pores) * 0.08 + edgeBevel * 0.36);
        } else {
          rough = clamp01(0.27 + veinStrength * 0.16 + (1.0 - pores) * 0.13);
        }
      } else if (kind === 'black-obsidian' || kind === 'black-tile') {
        const isTile = kind === 'black-tile';
        const warpA = tileableFbm(u, v, 3, 3, 22.4);
        const warpB = tileableFbm(u + 0.41, v + 0.67, 4, 3, 31.7);
        const fracture1 = Math.pow(
          1.0 - Math.abs(Math.sin((u * 1.0 + v * 2.0) * Math.PI * 2.0 + warpA * 6.8 + warpB * 2.2)),
          isTile ? 9.0 : 6.5
        );
        const fracture2 = Math.pow(
          1.0 - Math.abs(Math.sin((u * 3.0 - v * 1.0) * Math.PI * 2.0 + warpB * 7.4)),
          isTile ? 11.0 : 8.0
        );
        const smoke = tileableFbm(u, v, 5, 3, 29.1);
        const vein = Math.min(1.0, fracture1 * 0.72 + fracture2 * 0.55);
        const pores = tileableValueNoise(u, v, 48, 35.8);

        // Cool dark charcoal-obsidian slate (never warm/brownish under orange firelight)
        if (isTile) {
          r = lerp(0.052, 0.088, smoke);
          g = lerp(0.060, 0.100, smoke);
          b = lerp(0.082, 0.130, smoke);
        } else {
          r = lerp(0.082, 0.132, smoke);
          g = lerp(0.094, 0.148, smoke);
          b = lerp(0.118, 0.184, smoke);
        }

        // Crisp cool silver-slate mineral veins
        r = lerp(r, 0.32, vein * 0.46);
        g = lerp(g, 0.36, vein * 0.46);
        b = lerp(b, 0.43, vein * 0.46);

        h = isTile
          ? 0.53 - vein * 0.06 + (smoke - 0.5) * 0.04 + (pores - 0.5) * 0.04
          : 0.55 - vein * 0.16 + (smoke - 0.5) * 0.14 + (pores - 0.5) * 0.10;

        if (isTile) {
          const edgeDist = Math.min(u, 1 - u, v, 1 - v);
          const edgeBevel = 1.0 - smoothstep(0.012, 0.045, edgeDist);
          h -= edgeBevel * 0.62;
          r *= 1.0 - edgeBevel * 0.30;
          g *= 1.0 - edgeBevel * 0.30;
          b *= 1.0 - edgeBevel * 0.30;
          rough = clamp01(0.16 + vein * 0.13 + (1.0 - pores) * 0.08 + edgeBevel * 0.38);
        } else {
          rough = clamp01(0.20 + vein * 0.15 + (1.0 - pores) * 0.12);
        }
      } else if (kind === 'gilded-gold') {
        const hammered = tileableFbm(u, v, 12, 3, 41.2);
        const patina = tileableFbm(u, v, 6, 2, 47.9);
        const fineGrain = tileableValueNoise(u, v, 32, 51.3);

        // Isotropic hammered antique gold (avoids UV stretching on long border trim bars)
        r = lerp(0.78, 0.94, hammered * 0.65 + fineGrain * 0.35);
        g = lerp(0.60, 0.78, hammered * 0.65 + fineGrain * 0.35);
        b = lerp(0.21, 0.33, hammered * 0.65 + fineGrain * 0.35);

        const tarnish = smoothstep(0.60, 0.90, patina) * 0.22;
        r = lerp(r, 0.46, tarnish);
        g = lerp(g, 0.35, tarnish);
        b = lerp(b, 0.15, tarnish);

        h = 0.5 + (hammered - 0.5) * 0.20 + (fineGrain - 0.5) * 0.10 - tarnish * 0.16;
        rough = clamp01(0.20 + tarnish * 0.30 + (1.0 - fineGrain) * 0.10);
      } else {
        // Forged steel: anisotropic fine directional brush + subtle forge scale
        const streak = tileableValueNoise(u * 0.25, v, 64, 63.1);
        const forge = tileableFbm(u, v, 8, 3, 69.7);
        const tone = lerp(0.68, 0.88, streak * 0.65 + forge * 0.35);
        r = tone * 0.94;
        g = tone * 0.97;
        b = tone * 1.03;

        h = 0.5 + (streak - 0.5) * 0.24 + (forge - 0.5) * 0.16;
        rough = clamp01(0.18 + (1.0 - streak) * 0.15 + (1.0 - forge) * 0.08);
      }

      heightField[idx] = h;
      albedo[p4] = clampByte(r);
      albedo[p4 + 1] = clampByte(g);
      albedo[p4 + 2] = clampByte(b);
      albedo[p4 + 3] = 255;

      const roughByte = clampByte(rough);
      roughness[p4] = roughByte;
      roughness[p4 + 1] = roughByte;
      roughness[p4 + 2] = roughByte;
      roughness[p4 + 3] = 255;
    }
  }

  // Sobel-style wrapped finite difference for clean tangent-space normal map
  const strength =
    kind === 'white-tile' || kind === 'black-tile'
      ? 2.1
      : kind === 'forged-steel'
      ? 1.9
      : 2.0;

  for (let y = 0; y < size; y++) {
    const ym = (y - 1 + size) % size;
    const yp = (y + 1) % size;
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) % size;
      const xp = (x + 1) % size;
      const dx = (heightField[y * size + xp] - heightField[y * size + xm]) * strength;
      const dy = (heightField[yp * size + x] - heightField[ym * size + x]) * strength;

      let nx = -dx;
      let ny = -dy;
      let nz = 1.0;
      const invLen = 1.0 / Math.hypot(nx, ny, nz);
      nx *= invLen;
      ny *= invLen;
      nz *= invLen;

      const p4 = (y * size + x) * 4;
      normal[p4] = clampByte(nx * 0.5 + 0.5);
      normal[p4 + 1] = clampByte(ny * 0.5 + 0.5);
      normal[p4 + 2] = clampByte(nz * 0.5 + 0.5);
      normal[p4 + 3] = 255;
    }
  }

  return { size, albedo, normal, roughness };
}

export interface BrazierFlickerSample {
  intensity: number;
  warmShift: number; // 0..1 hotter amber-gold vs deeper orange
}

export function computeBrazierFlickerSample(
  elapsedTotal: number,
  seed: number,
  baseIntensity = 4.35
): BrazierFlickerSample {
  const wave1 = Math.sin(elapsedTotal * 5.6 + seed * 1.7);
  const wave2 = Math.cos(elapsedTotal * 9.1 + seed);
  const gust = Math.sin(elapsedTotal * 2.15 + seed * 3.1) * 0.5 + 0.5;
  const intensity = Math.max(0.5, baseIntensity + wave1 * 0.30 + wave2 * 0.17 + (gust - 0.5) * 0.24);
  const warmShift = clamp01(0.5 + wave1 * 0.28 + wave2 * 0.22);
  return { intensity, warmShift };
}

export interface ContactShadowState {
  visible: boolean;
  scale: number;
  opacity: number;
  y: number;
}

export function computeContactShadowTransform(
  piecePosY: number,
  boardSurfaceY: number,
  pieceType: string,
  isVisible: boolean
): ContactShadowState {
  if (!isVisible) {
    return { visible: false, scale: 0.01, opacity: 0, y: boardSurfaceY + 0.002 };
  }
  const heightAboveBoard = Math.max(0, piecePosY - boardSurfaceY);
  const heightFade = Math.max(0, 1.0 - heightAboveBoard / 0.65);
  const baseRadiusByType: Record<string, number> = {
    pawn: 0.86,
    rook: 0.96,
    knight: 0.98,
    bishop: 0.94,
    queen: 1.02,
    king: 1.06
  };
  const typeScale = baseRadiusByType[pieceType] ?? 0.95;
  return {
    visible: heightFade > 0.02,
    scale: typeScale * (1.0 + heightAboveBoard * 0.45),
    opacity: 0.48 * heightFade * heightFade,
    y: boardSurfaceY + 0.0022
  };
}

/**
 * Computes subtle lens focal compression during melee captures while returning
 * strictly to baseFov outside captures so idle/preset framing stays exact.
 */
export function computeCaptureDuelFov(
  baseFov: number,
  isCaptureActive: boolean,
  phase: 'approach' | 'strike' | 'return' | 'idle',
  phaseProgress: number
): number {
  if (!isCaptureActive || phase === 'idle') return baseFov;
  const p = clamp01(phaseProgress);
  if (phase === 'approach') {
    const smooth = p * p * (3 - 2 * p);
    return baseFov - smooth * 3.8;
  }
  if (phase === 'strike') {
    return baseFov - 3.8 - Math.sin(p * Math.PI) * 0.7;
  }
  const smoothRet = p * p * (3 - 2 * p);
  return baseFov - (1 - smoothRet) * 3.8;
}
