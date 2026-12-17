import * as THREE from 'three';

/**
 * Lean geometry prepass shared by the realistic-lighting ambient occlusion and the motion blur
 * (adapted from Mechanical Pianist's PostPipeline prepass). One reduced-resolution MRT draw of the
 * opaque scene:
 *   textures[0] = (screen-space motion over the frame in UV units, linear view depth, 1)
 *   textures[1] = (view-space normal, 1)
 * Motion uses each object's own world matrix from the previous prepass frame (tracked here, so the
 * engine does not need to tag movers) and the camera's previous view-projection. Objects that were
 * not drawn in the previous prepass frame count as static, so a prepass that resumes after idle
 * frames never produces a jump. Transparent, depth-less, point, sprite and line objects are left out
 * (dust cards, glows, shafts), as in the soft-particle depth pass.
 *
 * Nothing here runs or is allocated unless a feature that needs it is on.
 */

/** Far clear value for the depth channel (metres); anything at or beyond it is sky/background. */
export const PREPASS_FAR_DEPTH = 1.0e4;
/** Longest prepass side in pixels: half the drawing buffer, but never more than this. */
export const PREPASS_MAX_WIDTH = 1280;

/** Prepass size for a drawing buffer: half resolution, capped so 4K/dpr-2 screens stay cheap. */
export function prepassSize(bufferW: number, bufferH: number): { width: number; height: number } {
  const w = Math.max(1, bufferW);
  const h = Math.max(1, bufferH);
  const scale = Math.min(0.5, PREPASS_MAX_WIDTH / w);
  return { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)) };
}

const prepassVS = /* glsl */ `
uniform mat4 uPrevModel;
uniform mat4 uPrevViewProj;
#include <skinning_pars_vertex>
out vec4 vCur;
out vec4 vPrev;
out float vDepth;
out vec3 vNormal;
void main() {
  vec3 transformed = position;
  vec3 objectNormal = normal;
  #include <skinbase_vertex>
  #include <skinnormal_vertex>
  #include <skinning_vertex>
  vec4 lp = vec4(transformed, 1.0);
  vec3 ln = objectNormal;
  #ifdef USE_INSTANCING
  lp = instanceMatrix * lp;
  ln = mat3(instanceMatrix) * ln;
  #endif
  vec4 wp = modelMatrix * lp;
  vec4 mv = viewMatrix * wp;
  gl_Position = projectionMatrix * mv;
  vCur = gl_Position;
  vPrev = uPrevViewProj * (uPrevModel * lp);
  vDepth = -mv.z;
  vNormal = normalize(normalMatrix * ln);
}
`;

const prepassFS = /* glsl */ `
in vec4 vCur;
in vec4 vPrev;
in float vDepth;
in vec3 vNormal;
layout(location = 0) out vec4 outMotion;
layout(location = 1) out vec4 outNormal;
void main() {
  vec2 a = vCur.xy / vCur.w;
  vec2 b = vPrev.xy / max(vPrev.w, 1e-5);
  outMotion = vec4((a - b) * 0.5, vDepth, 1.0);
  vec3 n = normalize(vNormal) * (gl_FrontFacing ? 1.0 : -1.0);
  outNormal = vec4(n, 1.0);
}
`;

type Renderable = THREE.Object3D & {
  material?: THREE.Material | THREE.Material[];
  isPoints?: boolean;
  isSprite?: boolean;
  isLine?: boolean;
};

export class GeometryPrepass {
  readonly target: THREE.WebGLRenderTarget;
  private readonly material: THREE.ShaderMaterial;
  private readonly prevModel = new WeakMap<THREE.Object3D, { matrix: THREE.Matrix4; frame: number }>();
  private readonly hidden: THREE.Object3D[] = [];
  private readonly clearColor = new THREE.Color();
  private readonly farColor = new THREE.Color(0, 0, PREPASS_FAR_DEPTH);
  private frame = -10;
  private failed = false;

  private readonly collect = (o: THREE.Object3D): void => {
    const r = o as Renderable;
    let hide = !!(o.userData && o.userData.noSoftDepth) || !!r.isPoints || !!r.isSprite || !!r.isLine;
    const m = r.material;
    if (!hide && m) hide = Array.isArray(m) ? m.some((x) => x.transparent || !x.depthWrite) : m.transparent || !m.depthWrite;
    if (hide) this.hidden.push(o);
  };

  constructor() {
    this.target = new THREE.WebGLRenderTarget(1, 1, {
      count: 2,
      type: THREE.HalfFloatType,
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      depthBuffer: true,
      samples: 0,
    });
    this.material = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      uniforms: { uPrevModel: { value: new THREE.Matrix4() }, uPrevViewProj: { value: new THREE.Matrix4() } },
      vertexShader: prepassVS,
      fragmentShader: prepassFS,
      side: THREE.DoubleSide,
    });
    // Each object's world matrix as of the previous prepass frame (static, or new: the current one)
    this.material.onBeforeRender = (_r, _s, _c, _g, object) => {
      const entry = this.prevModel.get(object);
      const uPrev = this.material.uniforms.uPrevModel.value as THREE.Matrix4;
      if (entry && entry.frame === this.frame - 1) uPrev.copy(entry.matrix);
      else uPrev.copy(object.matrixWorld);
      if (entry) {
        entry.matrix.copy(object.matrixWorld);
        entry.frame = this.frame;
      } else {
        this.prevModel.set(object, { matrix: object.matrixWorld.clone(), frame: this.frame });
      }
      this.material.uniformsNeedUpdate = true;
    };
  }

  get motionTexture(): THREE.Texture {
    return this.target.textures[0];
  }

  get normalTexture(): THREE.Texture {
    return this.target.textures[1];
  }

  get width(): number {
    return this.target.width;
  }

  get height(): number {
    return this.target.height;
  }

  get ok(): boolean {
    return !this.failed;
  }

  setSize(bufferW: number, bufferH: number): boolean {
    const { width, height } = prepassSize(bufferW, bufferH);
    if (this.target.width === width && this.target.height === height) return false;
    this.target.setSize(width, height);
    return true;
  }

  /**
   * Draws motion, depth and normals. Call once per frame on frames that need it, outside any other
   * render. Shadow maps are left to the main pass (their pending update is preserved).
   * `prevViewProj` is the camera's view-projection on the previous frame (the current one for no camera motion).
   * `frameId` counts rendered frames (not prepass frames): an object's previous matrix is used only if it
   * was recorded on frame `frameId - 1`.
   */
  render(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera, prevViewProj: THREE.Matrix4, frameId: number): void {
    if (this.failed) return;
    this.frame = frameId;
    this.hidden.length = 0;
    scene.traverseVisible(this.collect);
    for (let i = 0; i < this.hidden.length; i++) this.hidden[i].visible = false;
    const prevTarget = renderer.getRenderTarget();
    const prevOverride = scene.overrideMaterial;
    const prevBackground = scene.background;
    const prevAutoClear = renderer.autoClear;
    const prevShadowAuto = renderer.shadowMap.autoUpdate;
    const prevShadowNeeds = renderer.shadowMap.needsUpdate;
    renderer.getClearColor(this.clearColor);
    const prevClearAlpha = renderer.getClearAlpha();
    try {
      (this.material.uniforms.uPrevViewProj.value as THREE.Matrix4).copy(prevViewProj);
      scene.overrideMaterial = this.material;
      scene.background = null;
      renderer.autoClear = true;
      renderer.shadowMap.autoUpdate = false;
      renderer.shadowMap.needsUpdate = false;
      renderer.setClearColor(this.farColor, 1);
      renderer.setRenderTarget(this.target);
      renderer.clear();
      renderer.render(scene, camera);
    } catch {
      this.failed = true;
    } finally {
      renderer.setRenderTarget(prevTarget);
      renderer.setClearColor(this.clearColor, prevClearAlpha);
      scene.overrideMaterial = prevOverride;
      scene.background = prevBackground;
      renderer.autoClear = prevAutoClear;
      renderer.shadowMap.autoUpdate = prevShadowAuto;
      renderer.shadowMap.needsUpdate = prevShadowNeeds;
      for (let i = 0; i < this.hidden.length; i++) this.hidden[i].visible = true;
      this.hidden.length = 0;
    }
  }

  dispose(): void {
    this.target.dispose();
    this.material.dispose();
  }
}
