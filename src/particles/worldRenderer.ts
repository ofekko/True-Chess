/**
 * World particle layer: every live dust particle is a camera-facing smoke card textured from the
 * HQ smoke atlas, lit from the key light, faded against the surfaces behind it (soft particles) and
 * drawn back-to-front with normal (premultiplied) alpha blending. Glints ride the same single
 * instanced draw as tiny additive sparkles that flash only when their facet catches the key light.
 * Grit particles are skipped here (see gritRenderer.ts).
 */
import * as THREE from 'three';
import type { ParticleEngine } from './particleEngine.ts';
import { sampleCurve } from './curves.ts';
import { GRIT } from './particlePool.ts';
import { ATLAS_COLS, ATLAS_ROWS, ATLAS_FRAMES, CARD_SIZE_SCALE, CARD_MAX_SCREEN_FRACTION, sortBackToFront } from './cardMath.ts';
import type { SoftDepth } from './softDepth.ts';

const VERT = /* glsl */ `
attribute vec2 corner;
attribute vec3 iPos;
attribute vec3 iColor;
attribute vec4 iParams; // size, alpha, additive, seed
attribute float iAge;
uniform float uScale;
uniform float uMaxPx;
uniform vec3 uLightW;
varying vec2 vUv;
varying vec2 vC;
varying vec4 vColor;
varying float vAdd;
varying float vViewZ;
varying float vWorldY;
varying float vRad;
void main() {
  float seed = iParams.w;
  vAdd = iParams.z;
  float alpha = iParams.y;
  float sizeW = iParams.x * ${CARD_SIZE_SCALE.toFixed(3)};
  // Cards sit on the board rather than half-buried in it (a puff spreads above the surface)
  vec3 centre = iPos + vec3(0.0, vAdd > 0.5 ? 0.0 : sizeW * 0.22, 0.0);
  vec4 mv = modelViewMatrix * vec4(centre, 1.0);
  float dist = max(0.05, -mv.z);
  if (vAdd > 0.5) {
    // Glint: a random facet (rotating with the spin) flashes only when it mirrors the key light to the eye
    float z = fract(seed * 91.17) * 2.0 - 1.0;
    float a = fract(seed * 47.53) * 6.2831853 + iAge * (2.0 + 4.0 * fract(seed * 13.37));
    float r = sqrt(max(0.0, 1.0 - z * z));
    vec3 n = vec3(r * cos(a), z, r * sin(a));
    vec3 toCam = cameraPosition - iPos;
    float toCamLen = length(toCam);
    vec3 v = toCamLen > 1e-5 ? toCam / toCamLen : vec3(0.0, 1.0, 0.0);
    vec3 lv = uLightW + v;
    float lvLen = length(lv);
    vec3 h = lvLen > 1e-5 ? lv / lvLen : uLightW;
    float ndh = max(0.0, dot(n, h));
    float flash = (dot(n, uLightW) > 0.0 && ndh > 1e-4) ? pow(ndh, 60.0) : 0.0;
    alpha *= 0.06 + flash * 3.0;
    sizeW *= 0.55;
  }
  float px = sizeW * uScale / dist;
  float maxPx = vAdd > 0.5 ? 9.0 : uMaxPx;
  if (px > maxPx) sizeW *= maxPx / px;
  // Sub-pixel cards fade instead of aliasing
  alpha *= clamp(px / 1.5, 0.0, 1.0);
  float spinMag = 0.15 + 0.55 * fract(seed * 31.71);
  float spin = fract(seed * 13.37) < 0.5 ? -spinMag : spinMag;
  float rot = seed * 6.2831853 + spin * iAge;
  float cs = cos(rot), sn = sin(rot);
  vec2 off = vec2(corner.x * cs - corner.y * sn, corner.x * sn + corner.y * cs) * (sizeW * 0.5);
  mv.xy += off;
  gl_Position = projectionMatrix * mv;
  float frame = min(${(ATLAS_FRAMES - 1).toFixed(1)}, floor(fract(seed * 7.919) * ${ATLAS_FRAMES.toFixed(1)}));
  float col = mod(frame, ${ATLAS_COLS.toFixed(1)});
  float row = floor(frame / ${ATLAS_COLS.toFixed(1)});
  vec2 cell = vec2(1.0 / ${ATLAS_COLS.toFixed(1)}, 1.0 / ${ATLAS_ROWS.toFixed(1)});
  vUv = vec2(col, ${(ATLAS_ROWS - 1).toFixed(1)} - row) * cell + (corner * 0.5 + 0.5) * cell;
  // Pseudo normal follows the card's screen position (not its spin) so lighting stays put as it turns
  vC = vec2(corner.x * cs - corner.y * sn, corner.x * sn + corner.y * cs);
  vRad = sizeW * 0.5;
  vViewZ = mv.z;
  // World height of this corner: view x/y axes expressed in world space are the rows of viewMatrix
  vWorldY = centre.y + off.x * viewMatrix[0][1] + off.y * viewMatrix[1][1];
  vColor = vec4(iColor, alpha);
}
`;

const FRAG = /* glsl */ `
#include <packing>
uniform sampler2D uAtlas;
uniform sampler2D uDepth;
uniform float uHasDepth;
uniform vec2 uViewport;
uniform vec2 uNearFar;
uniform vec3 uLightV;
uniform vec3 uKey;
uniform vec3 uAmb;
uniform vec3 uGlint;
uniform float uGroundY;
varying vec2 vUv;
varying vec2 vC;
varying vec4 vColor;
varying float vAdd;
varying float vViewZ;
varying float vWorldY;
varying float vRad;
void main() {
  float a;
  vec3 rgb;
  if (vAdd > 0.5) {
    float d2 = dot(vC, vC);
    // Tight core with a faint four-point flare
    float core = exp(-d2 * 9.0);
    float flare = exp(-abs(vC.x) * 14.0) * exp(-abs(vC.y) * 2.2) + exp(-abs(vC.y) * 14.0) * exp(-abs(vC.x) * 2.2);
    a = vColor.a * (core + flare * 0.35);
    rgb = vColor.rgb * uGlint;
  } else {
    vec4 tex = texture2D(uAtlas, vUv);
    a = tex.a * vColor.a;
    if (a < 0.003) discard;
    float r2 = min(1.0, dot(vC, vC));
    vec3 n = normalize(vec3(vC * 0.85, sqrt(max(0.0, 1.0 - r2 * 0.72))));
    float key = clamp((dot(n, uLightV) + 0.45) / 1.45, 0.0, 1.0);
    // Dense cores self-shadow a little; the underside (view-space down) sits in the board's shade
    float self = mix(1.0, 0.6, tex.a);
    float under = mix(0.65, 1.0, clamp(vC.y * 0.5 + 0.5, 0.0, 1.0));
    rgb = vColor.rgb * tex.rgb * (uAmb + uKey * key * self) * under;
  }
  // Soft edges: fade where the card meets the board plane (always) and any surface behind it (depth texture)
  float soft = smoothstep(0.0, clamp(vRad * 0.3, 0.006, 0.025), vWorldY - uGroundY);
  if (uHasDepth > 0.5) {
    float sceneZ = perspectiveDepthToViewZ(texture2D(uDepth, gl_FragCoord.xy / uViewport).x, uNearFar.x, uNearFar.y);
    float gap = (-sceneZ) - (-vViewZ);
    soft *= smoothstep(0.0, clamp(vRad * 0.35, 0.012, 0.04), gap);
  }
  a *= soft;
  gl_FragColor = vec4(rgb, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  gl_FragColor = vec4(gl_FragColor.rgb * a, a * (1.0 - vAdd));
}
`;

const ATLAS_URL = new URL('./assets/smoke-atlas.webp', import.meta.url).href;

export class WorldParticleRenderer {
  readonly mesh: THREE.Mesh;
  readonly material: THREE.ShaderMaterial;
  private readonly geometry: THREE.InstancedBufferGeometry;
  private readonly iPos: Float32Array;
  private readonly iColor: Float32Array;
  private readonly iParams: Float32Array;
  private readonly iAge: Float32Array;
  private readonly attrs: THREE.InstancedBufferAttribute[];
  private readonly keys: Uint16Array;
  /** Pool slot of each card candidate, sort output, and radix scratch. */
  private readonly slots: Uint16Array;
  private readonly sorted: Uint16Array;
  private readonly sortTmp: Uint16Array;
  private readonly counts = new Uint32Array(256);
  private readonly bufferSize = new THREE.Vector2();
  private readonly lightW = new THREE.Vector3(0.38, 0.85, 0.42).normalize();
  private softDepth: SoftDepth | null = null;
  /** Cards drawn last frame (for stats). */
  drawn = 0;
  private atlas: THREE.Texture | null = null;

  private readonly engine: ParticleEngine;

  constructor(engine: ParticleEngine, groundY: number) {
    this.engine = engine;
    const cap = engine.pool.capacity;
    this.iPos = new Float32Array(cap * 3);
    this.iColor = new Float32Array(cap * 3);
    this.iParams = new Float32Array(cap * 4);
    this.iAge = new Float32Array(cap);
    this.keys = new Uint16Array(cap);
    this.slots = new Uint16Array(cap);
    this.sorted = new Uint16Array(cap);
    this.sortTmp = new Uint16Array(cap);
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('corner', new THREE.BufferAttribute(new Float32Array([-1, -1, 1, -1, 1, 1, -1, 1]), 2));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    const mk = (arr: Float32Array, n: number) => new THREE.InstancedBufferAttribute(arr, n).setUsage(THREE.DynamicDrawUsage);
    const aPos = mk(this.iPos, 3), aCol = mk(this.iColor, 3), aPar = mk(this.iParams, 4), aAge = mk(this.iAge, 1);
    g.setAttribute('iPos', aPos);
    g.setAttribute('iColor', aCol);
    g.setAttribute('iParams', aPar);
    g.setAttribute('iAge', aAge);
    this.attrs = [aPos, aCol, aPar, aAge];
    g.instanceCount = 0;
    this.geometry = g;
    this.material = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: {
        uAtlas: { value: null },
        uDepth: { value: null },
        uHasDepth: { value: 0 },
        uViewport: { value: new THREE.Vector2(1, 1) },
        uNearFar: { value: new THREE.Vector2(0.1, 65) },
        uScale: { value: 800 },
        uMaxPx: { value: 160 },
        uLightW: { value: this.lightW.clone() },
        uLightV: { value: new THREE.Vector3(0, 1, 0) },
        uKey: { value: new THREE.Color(0.9, 0.86, 0.8) },
        uAmb: { value: new THREE.Color(0.32, 0.31, 0.32) },
        uGlint: { value: new THREE.Color(1.6, 1.0, 0.5) },
        uGroundY: { value: groundY },
      },
      transparent: true,
      depthTest: true,
      depthWrite: false,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      blendSrcAlpha: THREE.OneFactor,
      blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
      toneMapped: true,
    });
    this.mesh = new THREE.Mesh(this.geometry, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
    this.mesh.visible = false;
    this.mesh.name = 'particleWorldLayer';
    this.mesh.userData.noSoftDepth = true;
  }

  get visible(): boolean {
    return this.mesh.visible;
  }

  preloadAtlas(): void {
    this.ensureAtlas();
  }

  prepareShaderWarmUp(renderer: THREE.WebGLRenderer, camera: THREE.Camera, scene: THREE.Scene): void {
    this.ensureAtlas();
    const prevVis = this.mesh.visible;
    const prevCount = this.geometry.instanceCount;
    this.geometry.instanceCount = 1;
    this.mesh.visible = true;
    try {
      renderer.compile(this.mesh, camera, scene);
    } catch {
      // Ignore in non-WebGL test environments
    }
    this.geometry.instanceCount = prevCount;
    this.mesh.visible = prevVis;
  }

  private ensureAtlas(): void {
    if (this.atlas || typeof document === 'undefined') return;
    this.atlas = new THREE.TextureLoader().load(ATLAS_URL);
    this.atlas.colorSpace = THREE.NoColorSpace;
    this.atlas.anisotropy = 1;
    this.material.uniforms.uAtlas.value = this.atlas;
  }

  setSoftDepth(sd: SoftDepth | null): void {
    this.softDepth = sd;
  }

  /**
   * Lighting per frame: ambient tint (sky + firelight, linear RGB), the key light's colour and its
   * world direction (toward the light), and the warm glint colour.
   */
  setLighting(ar: number, ag: number, ab: number, kr: number, kg: number, kb: number, gr: number, gg: number, gb: number): void {
    const u = this.material.uniforms;
    (u.uAmb.value as THREE.Color).setRGB(ar, ag, ab);
    (u.uKey.value as THREE.Color).setRGB(kr, kg, kb);
    (u.uGlint.value as THREE.Color).setRGB(gr, gg, gb);
  }

  setKeyLightDirection(x: number, y: number, z: number): void {
    this.lightW.set(x, y, z).normalize();
    (this.material.uniforms.uLightW.value as THREE.Vector3).copy(this.lightW);
  }

  /** Builds the sorted instance list from the pool (skipping grit); hides the draw when nothing is alive. */
  update(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera): void {
    const pool = this.engine.pool;
    const n = pool.count;
    if (n === 0) {
      this.mesh.visible = false;
      this.geometry.instanceCount = 0;
      this.drawn = 0;
      return;
    }
    this.ensureAtlas();
    const e = camera.matrixWorldInverse.elements;
    const near = camera.near, far = camera.far;
    // View depth -> 16-bit key per card candidate (grit is drawn by the shard renderer instead)
    let m = 0;
    const keys = this.keys, slots = this.slots;
    for (let i = 0; i < n; i++) {
      if (pool.flags[i] & GRIT) continue;
      const i3 = i * 3;
      const x = pool.pos[i3], y = pool.pos[i3 + 1], z = pool.pos[i3 + 2];
      const vz = -(e[2] * x + e[6] * y + e[10] * z + e[14]);
      const k = (vz - near) / (far - near);
      keys[m] = k <= 0 ? 0 : k >= 1 ? 65535 : (k * 65535) | 0;
      slots[m] = i;
      m++;
    }
    sortBackToFront(keys, m, this.sorted, this.sortTmp, this.counts);
    const sorted = this.sorted;
    for (let j = 0; j < m; j++) {
      const i = slots[sorted[j]];
      const i3 = i * 3, j3 = j * 3, j4 = j * 4;
      const t = pool.t(i);
      this.iPos[j3] = pool.pos[i3]; this.iPos[j3 + 1] = pool.pos[i3 + 1]; this.iPos[j3 + 2] = pool.pos[i3 + 2];
      this.iColor[j3] = pool.col[i3]; this.iColor[j3 + 1] = pool.col[i3 + 1]; this.iColor[j3 + 2] = pool.col[i3 + 2];
      this.iParams[j4] = pool.size[i] * sampleCurve(pool.sizeCurve[i], t);
      this.iParams[j4 + 1] = pool.alpha[i] * sampleCurve(pool.alphaCurve[i], t);
      this.iParams[j4 + 2] = pool.additive[i];
      this.iParams[j4 + 3] = pool.seed[i];
      this.iAge[j] = pool.age[i];
    }
    this.drawn = m;
    this.mesh.visible = m > 0;
    this.geometry.instanceCount = m;
    if (m === 0) return;
    for (let a = 0; a < 4; a++) {
      const attr = this.attrs[a];
      attr.clearUpdateRanges();
      attr.addUpdateRange(0, m * attr.itemSize);
      attr.needsUpdate = true;
    }
    renderer.getDrawingBufferSize(this.bufferSize);
    const u = this.material.uniforms;
    (u.uViewport.value as THREE.Vector2).copy(this.bufferSize);
    (u.uNearFar.value as THREE.Vector2).set(near, far);
    u.uScale.value = this.bufferSize.y / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2));
    u.uMaxPx.value = this.bufferSize.y * CARD_MAX_SCREEN_FRACTION;
    (u.uLightV.value as THREE.Vector3).copy(this.lightW).transformDirection(camera.matrixWorldInverse);
    const sd = this.softDepth;
    const depthTex = sd && sd.available ? sd.texture : null;
    u.uDepth.value = depthTex;
    u.uHasDepth.value = depthTex ? 1 : 0;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.geometry.dispose();
    this.material.dispose();
    this.atlas?.dispose();
  }
}
