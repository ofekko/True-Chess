/**
 * A single understated shaft of key light over a capture, so the dust visibly catches light: one
 * open tapered cylinder aligned with the key-light direction, additive, with a soft falloff along
 * its length and across its width and a slowly drifting noise mask. Fades in and out with
 * shaftEnvelope(); Full quality in normal mode only (see shaftEnabled()).
 */
import * as THREE from 'three';
import { SHAFT_DURATION, shaftEnvelope } from './cardMath.ts';

const VERT = /* glsl */ `
varying vec2 vUv;
varying float vFacing;
void main() {
  vUv = uv;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vec3 n = normalize(mat3(modelMatrix) * normal);
  vec3 toCam = cameraPosition - wp.xyz;
  float len = length(toCam);
  vec3 viewDir = len > 1e-5 ? toCam / len : vec3(0.0, 1.0, 0.0);
  vFacing = abs(dot(n, viewDir));
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const FRAG = /* glsl */ `
uniform float uIntensity;
uniform float uTime;
uniform vec3 uColor;
varying vec2 vUv;
varying float vFacing;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}
void main() {
  // uv.y: 0 at the board, 1 toward the light. Brightest just above the dust, gone well before the top.
  float y = clamp(vUv.y, 0.0, 1.0);
  float facing = clamp(vFacing, 0.0, 1.0);
  float along = smoothstep(0.0, 0.12, y) * pow(max(1e-4, 1.0 - y), 1.6);
  float across = pow(max(1e-4, facing), 1.5);
  float n = noise(vec2(vUv.x * 9.0, y * 2.5 - uTime * 0.18)) * 0.6 + noise(vec2(vUv.x * 23.0 + uTime * 0.05, y * 6.0)) * 0.4;
  float a = uIntensity * along * across * mix(0.45, 1.0, n);
  gl_FragColor = vec4(uColor * a, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export const SHAFT_PEAK = 0.6;
const SHAFT_LENGTH = 2.6;

export class LightShaft {
  readonly mesh: THREE.Mesh;
  private readonly material: THREE.ShaderMaterial;
  private readonly geometry: THREE.CylinderGeometry;
  private readonly up = new THREE.Vector3(0, 1, 0);
  private readonly dir = new THREE.Vector3(0.38, 0.85, 0.42).normalize();
  private t = SHAFT_DURATION;
  private time = 0;
  enabled = true;

  constructor() {
    // Narrow at the board, opening toward the light; translated so y=0 is the board end
    this.geometry = new THREE.CylinderGeometry(0.42, 0.28, 1, 18, 1, true);
    this.geometry.translate(0, 0.5, 0);
    // CylinderGeometry uv.y runs 1 at the top: flip so 0 = board end
    const uv = this.geometry.getAttribute('uv') as THREE.BufferAttribute;
    for (let i = 0; i < uv.count; i++) uv.setY(i, 1 - uv.getY(i));
    this.material = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: { uIntensity: { value: 0 }, uTime: { value: 0 }, uColor: { value: new THREE.Color(1, 0.92, 0.8) } },
      transparent: true,
      depthWrite: false,
      depthTest: true,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      toneMapped: true,
    });
    this.mesh = new THREE.Mesh(this.geometry, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 4;
    this.mesh.visible = false;
    this.mesh.name = 'particleLightShaft';
    this.mesh.userData.noSoftDepth = true;
  }

  setLight(dirX: number, dirY: number, dirZ: number, r: number, g: number, b: number): void {
    this.dir.set(dirX, dirY, dirZ).normalize();
    (this.material.uniforms.uColor.value as THREE.Color).setRGB(r, g, b);
  }

  /** Starts a shaft over (x, groundY, z). */
  trigger(x: number, groundY: number, z: number): void {
    if (!this.enabled) return;
    this.t = 0;
    this.mesh.position.set(x, groundY - 0.01, z);
    this.mesh.quaternion.setFromUnitVectors(this.up, this.dir);
    this.mesh.scale.set(1, SHAFT_LENGTH, 1);
  }

  get active(): boolean {
    return this.t < SHAFT_DURATION;
  }

  update(dt: number): void {
    if (!this.enabled) this.t = SHAFT_DURATION;
    if (this.t >= SHAFT_DURATION) {
      this.mesh.visible = false;
      return;
    }
    this.t += dt;
    this.time += dt;
    const k = shaftEnvelope(this.t);
    this.material.uniforms.uIntensity.value = SHAFT_PEAK * k;
    this.material.uniforms.uTime.value = this.time;
    this.mesh.visible = k > 0;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.geometry.dispose();
    this.material.dispose();
  }
}
