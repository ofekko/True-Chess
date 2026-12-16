/**
 * World particle layer: one THREE.Points draw for every live particle. The shader draws soft round
 * sprites, stretches them along their screen-space velocity as a light motion blur, depth-tests
 * against the scene (no depth writes), tints dust by the current scene light and draws additive
 * glints and alpha dust in the same premultiplied pass.
 */
import * as THREE from 'three';
import type { ParticleEngine } from './particleEngine.ts';
import { sampleCurve } from './curves.ts';

const VERT = /* glsl */ `
attribute vec3 aVelocity;
attribute vec3 aColor;
attribute vec3 aSizeAlpha;
uniform float uScale;
uniform vec2 uViewport;
uniform float uStretch;
uniform vec3 uLight;
uniform vec3 uGlint;
varying vec4 vColor;
varying vec2 vDir;
varying float vRatio;
varying float vAdd;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vec4 clip = projectionMatrix * mv;
  float basePx = aSizeAlpha.x * uScale / max(0.05, -mv.z);
  // Screen-space streak toward where the particle was uStretch seconds ago
  vec4 tail = projectionMatrix * (modelViewMatrix * vec4(position - aVelocity * uStretch, 1.0));
  vec2 d = (clip.xy / clip.w - tail.xy / max(1e-4, tail.w)) * 0.5 * uViewport;
  float len = min(length(d), basePx * 3.0);
  vec2 dir = len > 0.25 ? normalize(d) : vec2(1.0, 0.0);
  float px = max(1.0, basePx) + len;
  gl_PointSize = px;
  clip.xy -= dir * (len * 0.5) / (0.5 * uViewport) * clip.w;
  // Depth-test the sprite as a sphere's front face, not its centre plane, so dust resting on the board
  // is not half-clipped by the surface it lies on
  vec4 front = projectionMatrix * vec4(mv.xy, mv.z + aSizeAlpha.x * 0.6, 1.0);
  clip.z = front.z / front.w * clip.w;
  gl_Position = clip;
  vDir = dir;
  vRatio = max(1.0, basePx) / px;
  vAdd = aSizeAlpha.z;
  vec3 lit = mix(aColor * uLight, aColor * uGlint, vAdd);
  // Streaks spread the same energy over more pixels; sub-pixel dust fades instead of aliasing
  float a = aSizeAlpha.y * sqrt(vRatio) * clamp(basePx / 1.25, 0.0, 1.0);
  vColor = vec4(lit, a);
}
`;

const FRAG = /* glsl */ `
varying vec4 vColor;
varying vec2 vDir;
varying float vRatio;
varying float vAdd;
void main() {
  vec2 c = gl_PointCoord * 2.0 - 1.0;
  c.y = -c.y;
  float along = dot(c, vDir);
  float across = dot(c, vec2(-vDir.y, vDir.x)) / vRatio;
  float d2 = along * along + across * across;
  if (d2 >= 1.0) discard;
  float f = 1.0 - d2;
  float a = vColor.a * f * sqrt(f);
  gl_FragColor = vec4(vColor.rgb, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  gl_FragColor = vec4(gl_FragColor.rgb * a, a * (1.0 - vAdd));
}
`;

export class WorldParticleRenderer {
  readonly points: THREE.Points;
  readonly material: THREE.ShaderMaterial;
  private readonly geometry: THREE.BufferGeometry;
  private readonly sizeAlpha: Float32Array;
  private readonly attrs: THREE.BufferAttribute[];
  private readonly sizeAlphaAttr: THREE.BufferAttribute;
  private readonly bufferSize = new THREE.Vector2();

  constructor(private readonly engine: ParticleEngine) {
    const pool = engine.pool;
    this.sizeAlpha = new Float32Array(pool.capacity * 3);
    this.geometry = new THREE.BufferGeometry();
    const pos = new THREE.BufferAttribute(pool.pos, 3).setUsage(THREE.DynamicDrawUsage);
    const vel = new THREE.BufferAttribute(pool.vel, 3).setUsage(THREE.DynamicDrawUsage);
    const col = new THREE.BufferAttribute(pool.col, 3).setUsage(THREE.DynamicDrawUsage);
    this.sizeAlphaAttr = new THREE.BufferAttribute(this.sizeAlpha, 3).setUsage(THREE.DynamicDrawUsage);
    this.geometry.setAttribute('position', pos);
    this.geometry.setAttribute('aVelocity', vel);
    this.geometry.setAttribute('aColor', col);
    this.geometry.setAttribute('aSizeAlpha', this.sizeAlphaAttr);
    this.attrs = [pos, vel, col, this.sizeAlphaAttr];
    this.geometry.setDrawRange(0, 0);
    this.material = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: {
        uScale: { value: 800 },
        uViewport: { value: new THREE.Vector2(1, 1) },
        uStretch: { value: 0.028 },
        uLight: { value: new THREE.Color(1, 1, 1) },
        uGlint: { value: new THREE.Color(1.6, 1.0, 0.5) },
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
    this.points = new THREE.Points(this.geometry, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 5;
    this.points.visible = false;
    this.points.name = 'particleWorldLayer';
  }

  /** Light tint for dust (linear RGB) and the warm glint colour; both change per frame with the firelight. */
  setLighting(lr: number, lg: number, lb: number, gr: number, gg: number, gb: number): void {
    (this.material.uniforms.uLight.value as THREE.Color).setRGB(lr, lg, lb);
    (this.material.uniforms.uGlint.value as THREE.Color).setRGB(gr, gg, gb);
  }

  /** Uploads only the live range; hides the draw entirely when nothing is alive. */
  update(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera): void {
    const pool = this.engine.pool;
    const n = pool.count;
    this.points.visible = n > 0;
    this.geometry.setDrawRange(0, n);
    if (n === 0) return;
    const sa = this.sizeAlpha;
    for (let i = 0; i < n; i++) {
      const t = pool.t(i);
      const i3 = i * 3;
      sa[i3] = pool.size[i] * sampleCurve(pool.sizeCurve[i], t);
      sa[i3 + 1] = pool.alpha[i] * sampleCurve(pool.alphaCurve[i], t);
      sa[i3 + 2] = pool.additive[i];
    }
    for (const a of this.attrs) {
      a.clearUpdateRanges();
      a.addUpdateRange(0, n * 3);
      a.needsUpdate = true;
    }
    renderer.getDrawingBufferSize(this.bufferSize);
    const u = this.material.uniforms;
    (u.uViewport.value as THREE.Vector2).copy(this.bufferSize);
    u.uScale.value = this.bufferSize.y / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2));
  }

  dispose(): void {
    this.points.removeFromParent();
    this.geometry.dispose();
    this.material.dispose();
  }
}
