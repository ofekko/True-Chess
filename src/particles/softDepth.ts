/**
 * Soft-particle depth: a half-resolution depth-only pre-pass of the opaque scene into a DepthTexture,
 * run only on frames where dust cards are on screen. Transparent objects, points, sprites, lines and
 * the particle layers themselves are hidden for the pass so they never cut the dust. WebGL2 (and
 * WEBGL_depth_texture on WebGL1) provide depth textures; without them, or if the pass fails, the
 * cards fall back to the analytic board-plane fade.
 */
import * as THREE from 'three';

const RESOLUTION_SCALE = 0.5;

export class SoftDepth {
  readonly available: boolean;
  private readonly target: THREE.WebGLRenderTarget | null = null;
  private readonly depthMaterial = new THREE.MeshBasicMaterial({ colorWrite: false });
  private readonly hidden: THREE.Object3D[] = [];
  private readonly size = new THREE.Vector2();
  private failed = false;
  /** Bound once so the per-frame traversal allocates nothing. */
  private readonly collect = (o: THREE.Object3D): void => {
    if (!o.visible) return;
    const anyO = o as THREE.Object3D & { material?: THREE.Material | THREE.Material[]; isPoints?: boolean; isSprite?: boolean; isLine?: boolean };
    let hide = !!(o.userData && o.userData.noSoftDepth) || !!anyO.isPoints || !!anyO.isSprite || !!anyO.isLine;
    const m = anyO.material;
    if (!hide && m) hide = Array.isArray(m) ? m.some((x) => x.transparent || !x.depthWrite) : (m.transparent || !m.depthWrite);
    if (hide) this.hidden.push(o);
  };

  constructor(renderer: THREE.WebGLRenderer) {
    const caps = renderer.capabilities;
    const ok = caps.isWebGL2 || renderer.extensions.has('WEBGL_depth_texture');
    if (ok) {
      try {
        const dt = new THREE.DepthTexture(1, 1);
        dt.type = THREE.UnsignedIntType;
        this.target = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: true, depthTexture: dt, samples: 0 });
      } catch {
        this.target = null;
      }
    }
    this.available = !!this.target;
  }

  get texture(): THREE.DepthTexture | null {
    return this.failed || !this.target ? null : (this.target.depthTexture as THREE.DepthTexture);
  }

  /** Renders the opaque scene's depth for this frame. Call outside any other render. */
  render(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera): void {
    const rt = this.target;
    if (!rt || this.failed) return;
    renderer.getDrawingBufferSize(this.size);
    const w = Math.max(1, Math.floor(this.size.x * RESOLUTION_SCALE));
    const h = Math.max(1, Math.floor(this.size.y * RESOLUTION_SCALE));
    if (rt.width !== w || rt.height !== h) rt.setSize(w, h);
    this.hidden.length = 0;
    scene.traverseVisible(this.collect);
    for (let i = 0; i < this.hidden.length; i++) this.hidden[i].visible = false;
    const prevTarget = renderer.getRenderTarget();
    const prevOverride = scene.overrideMaterial;
    const prevBackground = scene.background;
    const prevAutoClear = renderer.autoClear;
    const prevShadowAuto = renderer.shadowMap.autoUpdate;
    const prevShadowNeeds = renderer.shadowMap.needsUpdate;
    try {
      scene.overrideMaterial = this.depthMaterial;
      scene.background = null;
      renderer.autoClear = true;
      // Leave shadow maps to the main pass
      renderer.shadowMap.autoUpdate = false;
      renderer.shadowMap.needsUpdate = false;
      renderer.setRenderTarget(rt);
      renderer.render(scene, camera);
    } catch {
      this.failed = true;
    } finally {
      renderer.setRenderTarget(prevTarget);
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
    this.target?.depthTexture?.dispose();
    this.target?.dispose();
    this.depthMaterial.dispose();
  }
}
