/**
 * Procedural veined-marble material for fracture cut faces. Cut faces have no meaningful UVs, so the marble
 * is a solid (3D) texture evaluated in the piece's own space (the `marblePos` attribute = vertex position
 * in the unfractured piece), which keeps veins continuous across neighbouring chunks and avoids any albedo
 * seams. Shader-only: no texture download, a couple of kB of code.
 */
import * as THREE from 'three';

export const MARBLE_POS_ATTRIBUTE = 'marblePos';

export interface MarbleInteriorLook {
  base: number;
  vein: number;
  /** Secondary, softer cloud colour mixed through the base. */
  cloud: number;
  veinStrength: number;
  roughness: number;
}

export const MARBLE_INTERIOR_LOOKS: Record<'w' | 'b', MarbleInteriorLook> = {
  // Fresh Carrara-like white: warm white with soft grey veins
  w: { base: 0xf3efe7, vein: 0x8d8a86, cloud: 0xe2ddd4, veinStrength: 0.75, roughness: 0.62 },
  // Dark charcoal (Nero-like) with pale grey-white veins
  b: { base: 0x1b1c20, vein: 0x9fa2a8, cloud: 0x2a2b30, veinStrength: 0.55, roughness: 0.6 },
};

function vec3(hex: number): string {
  const c = new THREE.Color(hex).convertSRGBToLinear();
  return `vec3(${c.r.toFixed(4)}, ${c.g.toFixed(4)}, ${c.b.toFixed(4)})`;
}

const NOISE_GLSL = /* glsl */ `
float mi_hash(vec3 p) {
  p = fract(p * 0.3183099 + 0.1);
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float mi_noise(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(mi_hash(i + vec3(0, 0, 0)), mi_hash(i + vec3(1, 0, 0)), f.x),
                 mix(mi_hash(i + vec3(0, 1, 0)), mi_hash(i + vec3(1, 1, 0)), f.x), f.y),
             mix(mix(mi_hash(i + vec3(0, 0, 1)), mi_hash(i + vec3(1, 0, 1)), f.x),
                 mix(mi_hash(i + vec3(0, 1, 1)), mi_hash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}
float mi_fbm(vec3 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 5; i++) {
    v += a * mi_noise(p);
    p = p * 2.03 + vec3(1.7, 9.2, 4.1);
    a *= 0.5;
  }
  return v;
}
`;

/** Shader patch (exported for tests): GLSL computing the marble albedo from vMarblePos. */
export function marbleInteriorFragment(look: MarbleInteriorLook): string {
  return /* glsl */ `
  {
    vec3 mp = vMarblePos * 4.0;
    float turb = mi_fbm(mp * 1.3);
    // Diagonal veins distorted by turbulence; thin bright/dark lines plus a softer halo
    float vline = abs(sin(mp.x * 1.7 + mp.y * 2.6 + mp.z * 1.1 + turb * 7.0));
    float oneMinusV = max(1e-4, 1.0 - vline);
    float vein = pow(oneMinusV, 10.0) + 0.35 * pow(oneMinusV, 3.0);
    float fineBase = max(1e-4, 1.0 - abs(sin(mp.y * 5.0 - mp.z * 3.0 + mi_fbm(mp * 3.1) * 9.0)));
    float fine = pow(fineBase, 18.0) * 0.5;
    float cloud = mi_fbm(mp * 0.8 + 3.0);
    vec3 col = mix(${vec3(look.base)}, ${vec3(look.cloud)}, smoothstep(0.35, 0.8, cloud));
    col = mix(col, ${vec3(look.vein)}, clamp((vein + fine) * ${look.veinStrength.toFixed(3)}, 0.0, 1.0));
    // Crystalline grain of a fresh break
    col *= 0.94 + 0.12 * mi_noise(mp * 40.0);
    diffuseColor.rgb = col;
  }
`;
}

export function createInnerMarbleMaterial(color: 'w' | 'b'): THREE.MeshStandardMaterial {
  const look = MARBLE_INTERIOR_LOOKS[color];
  const mat = new THREE.MeshStandardMaterial({
    name: `marble_interior_${color}`,
    color: look.base,
    roughness: look.roughness, // fresh break: slightly matte vs the polished exterior (0.30-0.34)
    metalness: 0,
  });
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nattribute vec3 ${MARBLE_POS_ATTRIBUTE};\nvarying vec3 vMarblePos;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\nvMarblePos = ${MARBLE_POS_ATTRIBUTE};`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vMarblePos;\n${NOISE_GLSL}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\n${marbleInteriorFragment(look)}`);
  };
  mat.customProgramCacheKey = () => `marble_interior_${color}_v1`;
  return mat;
}

/** marblePos = chunk-local position + chunk centre, i.e. the vertex position in the unfractured piece. */
export function marblePositions(positions: Float32Array, center: readonly [number, number, number]): Float32Array {
  const out = new Float32Array(positions.length);
  for (let i = 0; i < positions.length; i += 3) {
    out[i] = positions[i] + center[0];
    out[i + 1] = positions[i + 1] + center[1];
    out[i + 2] = positions[i + 2] + center[2];
  }
  return out;
}
