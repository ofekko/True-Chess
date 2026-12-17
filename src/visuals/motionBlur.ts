import * as THREE from 'three';
import { FullScreenQuad, Pass } from 'three/examples/jsm/postprocessing/Pass.js';
import type { GeometryPrepass } from './geometryPrepass';

/**
 * Optional, subtle per-pixel motion blur (adapted from Mechanical Pianist's PostPipeline, after
 * McGuire et al. 2012 "A Reconstruction Filter for Plausible Motion Blur"): the largest motion per
 * tile, then per neighbourhood, then a depth-aware gather along it. Motion comes from the shared
 * geometry prepass (each object's previous world matrix and the camera's previous view-projection),
 * so moving pieces, knight leaps, duel captures, fracture chunks and camera moves all blur, while a
 * still scene under a still camera skips the prepass and every blur pass entirely.
 *
 * The pass and its targets exist only while the setting is on; turning it off disposes them.
 */

/** Largest blur radius in full-resolution pixels (one tile). */
export const MOTION_TILE_PX = 20;
/** Gather taps per pixel. */
export const MOTION_SAMPLES = 9;
/** Below this much on-screen camera motion (px, after the shutter) a frame counts as still. */
export const MOTION_MIN_PX = 0.5;

/** Shutter fraction for a 0..1 intensity setting (1 = a full frame interval, 180° shutter is 0.5). */
export function shutterForIntensity(intensity: number): number {
  if (!Number.isFinite(intensity)) return 0;
  return Math.min(1, Math.max(0, intensity));
}

const tmpA = new THREE.Vector4();
const tmpB = new THREE.Vector4();

/**
 * Largest on-screen displacement (pixels) of the given world points between two view-projections.
 * Used to decide whether the camera moved enough this frame to need blur.
 */
export function maxScreenDisplacementPx(
  prevViewProj: THREE.Matrix4,
  viewProj: THREE.Matrix4,
  points: ReadonlyArray<THREE.Vector3>,
  width: number,
  height: number
): number {
  let best = 0;
  for (const p of points) {
    tmpA.set(p.x, p.y, p.z, 1).applyMatrix4(viewProj);
    tmpB.set(p.x, p.y, p.z, 1).applyMatrix4(prevViewProj);
    if (tmpA.w <= 1e-6 || tmpB.w <= 1e-6) continue;
    const dx = ((tmpA.x / tmpA.w - tmpB.x / tmpB.w) * 0.5) * width;
    const dy = ((tmpA.y / tmpA.w - tmpB.y / tmpB.w) * 0.5) * height;
    best = Math.max(best, Math.hypot(dx, dy));
  }
  return best;
}

/** Whether the blur passes run this frame. */
export function shouldRunMotionBlur(input: {
  enabled: boolean;
  intensity: number;
  sceneMoving: boolean;
  cameraMotionPx: number;
}): boolean {
  const shutter = shutterForIntensity(input.intensity);
  if (!input.enabled || shutter <= 0) return false;
  return input.sceneMoving || input.cameraMotionPx * shutter >= MOTION_MIN_PX;
}

const quadVS = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const tileMaxFS = /* glsl */ `
uniform sampler2D tMotion;
uniform vec2 uRes;
uniform float uK;
uniform float uShutter;
void main() {
  vec2 origin = floor(gl_FragCoord.xy) * uK;
  vec2 best = vec2(0.0);
  float bl = 0.0;
  for (int y = 0; y < 64; y += 2) {
    if (float(y) >= uK) break;
    for (int x = 0; x < 64; x += 2) {
      if (float(x) >= uK) break;
      vec2 v = texture2D(tMotion, (origin + vec2(float(x), float(y)) + 1.0) / uRes).xy * uRes * 0.5 * uShutter;
      float l = dot(v, v);
      if (l > bl) { bl = l; best = v; }
    }
  }
  float L = sqrt(bl);
  if (L > uK) best *= uK / L;
  gl_FragColor = vec4(best, 0.0, 1.0);
}
`;

const neighborMaxFS = /* glsl */ `
uniform sampler2D tTile;
uniform vec2 uTileRes;
void main() {
  vec2 best = vec2(0.0);
  float bl = 0.0;
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      vec2 v = texture2D(tTile, (floor(gl_FragCoord.xy) + vec2(float(x), float(y)) + 0.5) / uTileRes).xy;
      float l = dot(v, v);
      if (l > bl) { bl = l; best = v; }
    }
  }
  gl_FragColor = vec4(best, 0.0, 1.0);
}
`;

const gatherFS = /* glsl */ `
uniform sampler2D tColor;
uniform sampler2D tMotion;
uniform sampler2D tNeighbor;
uniform vec2 uRes;
uniform float uK;
uniform float uShutter;
varying vec2 vUv;
const float SOFT_Z = 0.03;
vec2 velPx(vec2 uv) {
  vec2 v = texture2D(tMotion, uv).xy * uRes * 0.5 * uShutter;
  float l = length(v);
  return l > uK ? v * (uK / l) : v;
}
float cone(float d, float v) { return clamp(1.0 - d / v, 0.0, 1.0); }
float cylinder(float d, float v) { return 1.0 - smoothstep(0.95 * v, 1.05 * v, d); }
float inFront(float za, float zb) { return clamp(1.0 - (za - zb) / SOFT_Z, 0.0, 1.0); }
void main() {
  vec4 cX4 = texture2D(tColor, vUv);
  vec2 vN = texture2D(tNeighbor, vUv).xy;
  float lN = length(vN);
  if (lN < 0.5) { gl_FragColor = cX4; return; }
  vec2 vX = velPx(vUv);
  float lX = max(length(vX), 0.5);
  float zX = texture2D(tMotion, vUv).z;
  float w = 1.0 / lX;
  vec3 sum = cX4.rgb * w;
  float j = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5;
  for (int i = 0; i < SAMPLES; i++) {
    if (i == (SAMPLES - 1) / 2) continue;
    float t = mix(-1.0, 1.0, (float(i) + j + 1.0) / float(SAMPLES + 1));
    vec2 uvY = vUv + vN * t / uRes;
    float d = abs(t) * lN;
    float lY = max(length(velPx(uvY)), 0.5);
    float zY = texture2D(tMotion, uvY).z;
    float a = inFront(zY, zX) * cone(d, lY) + inFront(zX, zY) * cone(d, lX) + cylinder(d, lY) * cylinder(d, lX) * 2.0;
    w += a;
    sum += a * texture2D(tColor, uvY).rgb;
  }
  gl_FragColor = vec4(sum / w, cX4.a);
}
`;

export class MotionBlurPass extends Pass {
  shutter = 0;
  private readonly rtTile: THREE.WebGLRenderTarget;
  private readonly rtNeighbor: THREE.WebGLRenderTarget;
  private readonly tileQuad: FullScreenQuad;
  private readonly neighborQuad: FullScreenQuad;
  private readonly gatherQuad: FullScreenQuad;
  private readonly bufferSize = new THREE.Vector2();
  private readonly prepass: GeometryPrepass;

  constructor(prepass: GeometryPrepass) {
    super();
    this.prepass = prepass;
    this.needsSwap = true;
    const nearest = () =>
      new THREE.WebGLRenderTarget(1, 1, {
        type: THREE.HalfFloatType,
        minFilter: THREE.NearestFilter,
        magFilter: THREE.NearestFilter,
        depthBuffer: false,
      });
    this.rtTile = nearest();
    this.rtNeighbor = nearest();
    const mat = (fs: string, uniforms: Record<string, THREE.IUniform>, defines?: Record<string, number>) =>
      new THREE.ShaderMaterial({ uniforms, ...(defines ? { defines } : {}), vertexShader: quadVS, fragmentShader: fs, depthTest: false, depthWrite: false });
    this.tileQuad = new FullScreenQuad(
      mat(tileMaxFS, { tMotion: { value: null }, uRes: { value: new THREE.Vector2() }, uK: { value: MOTION_TILE_PX }, uShutter: { value: 0 } })
    );
    this.neighborQuad = new FullScreenQuad(mat(neighborMaxFS, { tTile: { value: null }, uTileRes: { value: new THREE.Vector2() } }));
    this.gatherQuad = new FullScreenQuad(
      mat(
        gatherFS,
        {
          tColor: { value: null },
          tMotion: { value: null },
          tNeighbor: { value: null },
          uRes: { value: new THREE.Vector2() },
          uK: { value: MOTION_TILE_PX },
          uShutter: { value: 0 },
        },
        { SAMPLES: MOTION_SAMPLES }
      )
    );
  }

  render(
    renderer: THREE.WebGLRenderer,
    writeBuffer: THREE.WebGLRenderTarget,
    readBuffer: THREE.WebGLRenderTarget
  ): void {
    const w = readBuffer.width;
    const h = readBuffer.height;
    this.bufferSize.set(w, h);
    const tw = Math.max(1, Math.ceil(w / MOTION_TILE_PX));
    const th = Math.max(1, Math.ceil(h / MOTION_TILE_PX));
    if (this.rtTile.width !== tw || this.rtTile.height !== th) {
      this.rtTile.setSize(tw, th);
      this.rtNeighbor.setSize(tw, th);
    }
    const tu = (this.tileQuad.material as THREE.ShaderMaterial).uniforms;
    tu.tMotion.value = this.prepass.motionTexture;
    tu.uRes.value.copy(this.bufferSize);
    tu.uShutter.value = this.shutter;
    renderer.setRenderTarget(this.rtTile);
    this.tileQuad.render(renderer);
    const nu = (this.neighborQuad.material as THREE.ShaderMaterial).uniforms;
    nu.tTile.value = this.rtTile.texture;
    nu.uTileRes.value.set(tw, th);
    renderer.setRenderTarget(this.rtNeighbor);
    this.neighborQuad.render(renderer);
    const gu = (this.gatherQuad.material as THREE.ShaderMaterial).uniforms;
    gu.tColor.value = readBuffer.texture;
    gu.tMotion.value = this.prepass.motionTexture;
    gu.tNeighbor.value = this.rtNeighbor.texture;
    gu.uRes.value.copy(this.bufferSize);
    gu.uShutter.value = this.shutter;
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    this.gatherQuad.render(renderer);
  }

  dispose(): void {
    this.rtTile.dispose();
    this.rtNeighbor.dispose();
    for (const q of [this.tileQuad, this.neighborQuad, this.gatherQuad]) {
      (q.material as THREE.Material).dispose();
      q.dispose();
    }
  }
}
