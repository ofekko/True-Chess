import * as THREE from 'three';

/**
 * Realistic Lighting (hardware GPUs only), adapted from the physical techniques behind Mechanical
 * Pianist's look, tuned for the cathedral rather than its golden-hour presets:
 *  - soft RectAreaLight sources (a cool clerestory window behind the board, a small warm narthex
 *    panel from the player's side) for natural elongated speculars on marble, wood, copper and the
 *    board; RectAreaLightUniformsLib is loaded lazily, so its LTC tables cost nothing while off;
 *  - room bounce captured from the lit scene: a cube capture of the cathedral and board (pieces and
 *    effects hidden) prefiltered with PMREM into scene.environment, in place of most of the flat
 *    hemisphere fill; captured once when enabled and again on demand (board skin change), never per frame;
 *  - ambient occlusion and highlight roll-off are handled in the post pipeline (cinematicPost.ts).
 * Turning it off removes the lights, restores the original environment and fill, and disposes the capture.
 */

export const REALISTIC_LIGHTING_CONFIG = {
  /** Cool daylight through a high clerestory window behind the board (north rose side). */
  window: { color: 0xdbe6ff, intensity: 2.6, width: 2.8, height: 1.1, position: [-0.7, 3.5, -2.6], target: [0, 0.78, 0.15] },
  /** Small warm panel from the player's side (south narthex), for long reflections down piece fronts. */
  narthex: { color: 0xffd3a0, intensity: 1.1, width: 1.6, height: 0.55, position: [1.9, 2.5, 3.1], target: [0, 0.85, 0] },
  /** Share of the flat hemisphere fill kept while the captured bounce supplies the rest. */
  hemiFillScale: 0.45,
  /** Share of the south fill directional light kept (the narthex panel takes over its role). */
  southFillScale: 0.6,
  /** scene.environmentIntensity while the captured bounce is the environment. */
  bounceEnvIntensity: 0.5,
  /** Where the bounce is captured: just above the board centre, where the pieces stand. */
  probe: [0, 1.15, 0],
  probeResolution: 128,
  /** Highlight roll-off applied before the ACES curve (film pass). */
  rolloff: 0.18,
} as const;

/** The setting only takes effect on hardware GPUs; software WebGL always uses the core path. */
export function isRealisticLightingActive(settingOn: boolean, isSoftwareGl: boolean): boolean {
  return Boolean(settingOn) && !isSoftwareGl;
}

/** Fill intensities for the given state, from the base (core path) values. */
export function fillIntensities(base: { hemi: number; southFill: number }, active: boolean): { hemi: number; southFill: number } {
  if (!active) return { hemi: base.hemi, southFill: base.southFill };
  return {
    hemi: base.hemi * REALISTIC_LIGHTING_CONFIG.hemiFillScale,
    southFill: base.southFill * REALISTIC_LIGHTING_CONFIG.southFillScale,
  };
}

let rectLibReady: Promise<void> | null = null;
/** Loads and initialises RectAreaLightUniformsLib once (its own chunk; fetched only when first needed). */
function loadRectAreaLib(): Promise<void> {
  if (!rectLibReady) {
    rectLibReady = import('three/examples/jsm/lights/RectAreaLightUniformsLib.js').then((m) => {
      m.RectAreaLightUniformsLib.init();
    });
    rectLibReady.catch(() => {
      rectLibReady = null;
    });
  }
  return rectLibReady;
}

export interface RealisticLightingOptions {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  hemiLight: THREE.HemisphereLight;
  southFillLight: THREE.DirectionalLight;
  /** Top-level scene children kept in the bounce capture (cathedral, board, lights, flame glows). */
  keepInCapture: (object: THREE.Object3D) => boolean;
  /** Called after lights or environment change (shadow/material refresh hooks). */
  onChange?: () => void;
}

export class RealisticLightingRig {
  private readonly base: { hemi: number; southFill: number; envIntensity: number };
  private enabled = false;
  private lights: THREE.RectAreaLight[] = [];
  private captured: THREE.Texture | null = null;
  /** The environment the capture replaced (restored when turned off). */
  private baseEnv: THREE.Texture | null = null;
  private captureRequested = false;
  private captureReady = false;
  private token = 0;
  private readonly hidden: THREE.Object3D[] = [];
  private readonly opts: RealisticLightingOptions;

  constructor(opts: RealisticLightingOptions) {
    this.opts = opts;
    this.base = {
      hemi: opts.hemiLight.intensity,
      southFill: opts.southFillLight.intensity,
      envIntensity: opts.scene.environmentIntensity,
    };
  }

  get isEnabled(): boolean {
    return this.enabled;
  }

  get hasCapturedBounce(): boolean {
    return this.captured !== null;
  }

  get rectLightCount(): number {
    return this.lights.length;
  }

  /** Turns the rig on or off. Lights appear once the area-light tables have loaded. */
  setEnabled(on: boolean): void {
    if (on === this.enabled) return;
    this.enabled = on;
    const token = ++this.token;
    if (!on) {
      this.teardown();
      return;
    }
    const fills = fillIntensities(this.base, true);
    this.opts.hemiLight.intensity = fills.hemi;
    this.opts.southFillLight.intensity = fills.southFill;
    this.captureRequested = true;
    loadRectAreaLib()
      .then(() => {
        if (token !== this.token || !this.enabled) return;
        this.addLights();
        this.opts.onChange?.();
      })
      .catch(() => {
        // Without the tables the area lights are skipped; bounce and AO still apply.
      });
  }

  /** Marks the scene ready for capture (cathedral loaded) and/or asks for a fresh bounce capture. */
  requestBounceCapture(sceneReady = true): void {
    if (sceneReady) this.captureReady = true;
    this.captureRequested = true;
  }

  /** Runs a pending capture. Call before rendering a frame; does nothing on most frames. */
  update(): void {
    if (!this.enabled || !this.captureRequested || !this.captureReady) return;
    this.captureRequested = false;
    this.captureBounce();
  }

  private addLights(): void {
    const cfg = REALISTIC_LIGHTING_CONFIG;
    for (const spec of [cfg.window, cfg.narthex]) {
      const l = new THREE.RectAreaLight(spec.color, spec.intensity, spec.width, spec.height);
      l.name = 'realistic-area-light';
      l.position.set(spec.position[0], spec.position[1], spec.position[2]);
      l.lookAt(spec.target[0], spec.target[1], spec.target[2]);
      this.opts.scene.add(l);
      this.lights.push(l);
    }
  }

  private captureBounce(): void {
    const { renderer, scene } = this.opts;
    if (scene.environment !== this.captured) this.baseEnv = scene.environment;
    const cfg = REALISTIC_LIGHTING_CONFIG;
    const cubeRT = new THREE.WebGLCubeRenderTarget(cfg.probeResolution, { type: THREE.HalfFloatType });
    const cubeCam = new THREE.CubeCamera(0.05, 42.0, cubeRT);
    cubeCam.position.set(cfg.probe[0], cfg.probe[1], cfg.probe[2]);
    const prevEnv = scene.environment;
    const prevEnvIntensity = scene.environmentIntensity;
    const sm = renderer.shadowMap;
    const prevAuto = sm.autoUpdate;
    this.hidden.length = 0;
    for (const child of scene.children) {
      if (child.visible && !this.opts.keepInCapture(child)) this.hidden.push(child);
    }
    let pmrem: THREE.PMREMGenerator | null = null;
    try {
      for (const o of this.hidden) o.visible = false;
      // Light the capture with the original environment, so recaptures never feed back on themselves
      scene.environment = this.baseEnv;
      scene.environmentIntensity = this.base.envIntensity;
      // Shadows drawn once for all six faces (without the hidden pieces), then again for the main pass
      sm.autoUpdate = false;
      sm.needsUpdate = true;
      cubeCam.update(renderer, scene);
      pmrem = new THREE.PMREMGenerator(renderer);
      const tex = pmrem.fromCubemap(cubeRT.texture).texture;
      const old = this.captured;
      this.captured = tex;
      if (old && old !== tex) old.dispose();
    } catch {
      // Keep whatever environment was there
    } finally {
      for (const o of this.hidden) o.visible = true;
      this.hidden.length = 0;
      sm.autoUpdate = prevAuto;
      sm.needsUpdate = true;
      pmrem?.dispose();
      cubeRT.dispose();
      scene.environment = this.captured && this.enabled ? this.captured : prevEnv;
      scene.environmentIntensity = this.captured && this.enabled ? cfg.bounceEnvIntensity : prevEnvIntensity;
    }
    this.opts.onChange?.();
  }

  private teardown(): void {
    const { scene } = this.opts;
    for (const l of this.lights) {
      scene.remove(l);
      l.dispose();
    }
    this.lights = [];
    if (this.captured) {
      if (scene.environment === this.captured) scene.environment = this.baseEnv;
      this.captured.dispose();
      this.captured = null;
    }
    scene.environmentIntensity = this.base.envIntensity;
    this.opts.hemiLight.intensity = this.base.hemi;
    this.opts.southFillLight.intensity = this.base.southFill;
    this.captureRequested = false;
    this.opts.onChange?.();
  }

  dispose(): void {
    if (this.enabled) {
      this.enabled = false;
      this.token++;
      this.teardown();
    }
  }
}
