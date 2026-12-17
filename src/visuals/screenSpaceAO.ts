import * as THREE from 'three';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import type { GeometryPrepass } from './geometryPrepass';

/**
 * Subtle screen-space ambient occlusion for Realistic Lighting (adapted from Mechanical Pianist's
 * PostPipeline AO): a normal-oriented hemisphere of 12 samples tested against the prepass depth, at
 * the prepass's reduced resolution, then a depth-aware separable blur. The result is a grey occlusion
 * texture the film pass multiplies in (see cinematicPost.ts); it is recomputed only on frames where the
 * prepass ran (camera or scene motion), so idle frames reuse it.
 */

export const AO_CONFIG = {
  /** World-space sample radius (metres): about a quarter of a board square, so it grounds piece bases and the board rim. */
  radius: 0.07,
  /** How strongly the film pass applies the occlusion (0..1). Kept low: grounding, not dirt. */
  strength: 0.55,
  /** Occlusion fades out between these view depths (metres) so distant cathedral surfaces stay clean. */
  fadeStart: 7,
  fadeEnd: 14,
} as const;

const quadVS = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const aoFS = /* glsl */ `
uniform sampler2D tMotion;
uniform sampler2D tNormal;
uniform vec2 uProj; // projection [0][0], [1][1]
uniform float uRadius;
uniform vec2 uFade;
varying vec2 vUv;
vec3 viewPos(vec2 uv, float d) { return vec3((uv * 2.0 - 1.0) / uProj * d, -d); }
void main() {
  float d = texture2D(tMotion, vUv).z;
  if (d > uFade.y) { gl_FragColor = vec4(1.0); return; }
  vec3 P = viewPos(vUv, d);
  vec3 N = normalize(texture2D(tNormal, vUv).xyz);
  float a = 6.2831853 * fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  vec3 r = vec3(cos(a), sin(a), 0.0);
  vec3 T = normalize(r - N * dot(r, N));
  vec3 B = cross(N, T);
  // half-float depth: allow for its precision at this distance
  float bias = 0.002 + 0.0012 * d;
  float occ = 0.0;
  for (int i = 0; i < 12; i++) {
    float fi = float(i);
    float u = (fi + 0.5) / 12.0;
    float phi = fi * 2.3999632;
    float cr = sqrt(u);
    vec3 k = vec3(cos(phi) * cr, sin(phi) * cr, sqrt(1.0 - u));
    float scale = mix(0.2, 1.0, u * u);
    vec3 S = P + (T * k.x + B * k.y + N * k.z) * uRadius * scale;
    vec2 suv = (S.xy * uProj / -S.z) * 0.5 + 0.5;
    if (suv.x < 0.0 || suv.y < 0.0 || suv.x > 1.0 || suv.y > 1.0) continue;
    float sd = texture2D(tMotion, suv).z;
    float range = smoothstep(0.0, 1.0, uRadius / max(abs(d - sd), 1e-4));
    occ += (sd < -S.z - bias ? 1.0 : 0.0) * range;
  }
  float ao = clamp(1.0 - occ / 12.0, 0.0, 1.0);
  ao = mix(ao, 1.0, smoothstep(uFade.x, uFade.y, d));
  gl_FragColor = vec4(vec3(ao), 1.0);
}
`;

const aoBlurFS = /* glsl */ `
uniform sampler2D tAO;
uniform sampler2D tMotion;
uniform vec2 uStep;
varying vec2 vUv;
void main() {
  float d0 = texture2D(tMotion, vUv).z;
  float s = 0.0;
  float w = 0.0;
  for (int i = -3; i <= 3; i++) {
    vec2 uv = vUv + uStep * float(i);
    float d = texture2D(tMotion, uv).z;
    float k = exp(-abs(d - d0) / max(0.004 * d0, 1e-4)) * (1.0 - abs(float(i)) / 4.0);
    s += texture2D(tAO, uv).r * k;
    w += k;
  }
  gl_FragColor = vec4(vec3(s / max(w, 1e-4)), 1.0);
}
`;

export class ScreenSpaceAO {
  private readonly rtA: THREE.WebGLRenderTarget;
  private readonly rtB: THREE.WebGLRenderTarget;
  private readonly aoQuad: FullScreenQuad;
  private readonly blurQuad: FullScreenQuad;
  private valid = false;

  constructor() {
    const rt = () =>
      new THREE.WebGLRenderTarget(1, 1, {
        type: THREE.HalfFloatType,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        depthBuffer: false,
      });
    this.rtA = rt();
    this.rtB = rt();
    const mat = (fs: string, uniforms: Record<string, THREE.IUniform>) =>
      new THREE.ShaderMaterial({ uniforms, vertexShader: quadVS, fragmentShader: fs, depthTest: false, depthWrite: false });
    this.aoQuad = new FullScreenQuad(
      mat(aoFS, {
        tMotion: { value: null },
        tNormal: { value: null },
        uProj: { value: new THREE.Vector2() },
        uRadius: { value: AO_CONFIG.radius },
        uFade: { value: new THREE.Vector2(AO_CONFIG.fadeStart, AO_CONFIG.fadeEnd) },
      })
    );
    this.blurQuad = new FullScreenQuad(mat(aoBlurFS, { tAO: { value: null }, tMotion: { value: null }, uStep: { value: new THREE.Vector2() } }));
  }

  /** The current occlusion (white until the first update). */
  get texture(): THREE.Texture {
    return this.rtA.texture;
  }

  get hasResult(): boolean {
    return this.valid;
  }

  invalidate(): void {
    this.valid = false;
  }

  /** Recomputes the occlusion from a prepass drawn this frame for `camera`. */
  update(renderer: THREE.WebGLRenderer, prepass: GeometryPrepass, camera: THREE.PerspectiveCamera): void {
    const w = prepass.width;
    const h = prepass.height;
    if (this.rtA.width !== w || this.rtA.height !== h) {
      this.rtA.setSize(w, h);
      this.rtB.setSize(w, h);
    }
    const prevTarget = renderer.getRenderTarget();
    const au = (this.aoQuad.material as THREE.ShaderMaterial).uniforms;
    au.tMotion.value = prepass.motionTexture;
    au.tNormal.value = prepass.normalTexture;
    au.uProj.value.set(camera.projectionMatrix.elements[0], camera.projectionMatrix.elements[5]);
    renderer.setRenderTarget(this.rtA);
    this.aoQuad.render(renderer);
    const bu = (this.blurQuad.material as THREE.ShaderMaterial).uniforms;
    bu.tMotion.value = prepass.motionTexture;
    bu.tAO.value = this.rtA.texture;
    bu.uStep.value.set(1 / w, 0);
    renderer.setRenderTarget(this.rtB);
    this.blurQuad.render(renderer);
    bu.tAO.value = this.rtB.texture;
    bu.uStep.value.set(0, 1 / h);
    renderer.setRenderTarget(this.rtA);
    this.blurQuad.render(renderer);
    renderer.setRenderTarget(prevTarget);
    this.valid = true;
  }

  dispose(): void {
    this.rtA.dispose();
    this.rtB.dispose();
    (this.aoQuad.material as THREE.Material).dispose();
    (this.blurQuad.material as THREE.Material).dispose();
    this.aoQuad.dispose();
    this.blurQuad.dispose();
  }
}
