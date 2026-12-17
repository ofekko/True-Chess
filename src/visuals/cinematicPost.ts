import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { POST_PROCESS_CONFIG } from './visualConfig';
import { GeometryPrepass } from './geometryPrepass';
import { AO_CONFIG, ScreenSpaceAO } from './screenSpaceAO';
import { MotionBlurPass, maxScreenDisplacementPx, shouldRunMotionBlur, shutterForIntensity } from './motionBlur';
import { REALISTIC_LIGHTING_CONFIG } from './realisticLighting';

const FilmicVignetteShader = {
  uniforms: {
    tDiffuse: { value: null },
    uVignetteDarkness: { value: POST_PROCESS_CONFIG.vignetteDarkness },
    uVignetteOffset: { value: POST_PROCESS_CONFIG.vignetteOffset },
    uContrast: { value: POST_PROCESS_CONFIG.contrast },
    uGrainAmount: { value: POST_PROCESS_CONFIG.grainAmount },
    uTime: { value: 0 },
    // Realistic Lighting: screen-space occlusion (0 = off) and highlight roll-off before ACES (0 = off)
    tAO: { value: null as THREE.Texture | null },
    uAO: { value: 0 },
    uRolloff: { value: 0 }
  },
  vertexShader: `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: `
    uniform sampler2D tDiffuse;
    uniform float uVignetteDarkness;
    uniform float uVignetteOffset;
    uniform float uContrast;
    uniform float uGrainAmount;
    uniform float uTime;
    uniform sampler2D tAO;
    uniform float uAO;
    uniform float uRolloff;
    varying vec2 vUv;

    float filmHash(vec2 co) {
      return fract(sin(dot(co, vec2(12.9898, 78.233)) + fract(uTime) * 43.17) * 43758.5453);
    }

    void main() {
      vec4 texel = texture2D(tDiffuse, vUv);
      vec3 col = clamp(texel.rgb, vec3(0.0), vec3(64.0));

      if (uAO > 0.0) {
        // Grounding occlusion; self-lit highlights (flames, glass, sparks) keep their light
        float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
        float k = uAO * (1.0 - smoothstep(1.0, 3.0, lum));
        col *= mix(1.0, texture2D(tAO, vUv).r, k);
      }
      if (uRolloff > 0.0) {
        // Gentle highlight shoulder before the ACES curve (hue-preserving), as in Mechanical Pianist's grade
        float hl = dot(col, vec3(0.2126, 0.7152, 0.0722));
        col *= 1.0 / (1.0 + uRolloff * max(hl - 0.8, 0.0));
      }

      // Subtle midtone contrast S-curve in linear HDR without crushing darks or clipping whites
      col = max(vec3(0.0), (col - 0.18) * uContrast + 0.18);

      // Gentle optical vignette toward frame periphery
      vec2 centered = (vUv - 0.5) * vec2(1.12, 1.0);
      float dist = length(centered);
      float vig = smoothstep(uVignetteOffset, uVignetteOffset - 0.65, dist);
      col *= mix(1.0 - uVignetteDarkness, 1.0, vig);

      // Ultra-subtle filmic micro-dither to eliminate shadow gradient banding
      float dither = (filmHash(gl_FragCoord.xy) - 0.5) * uGrainAmount;
      col = max(vec3(0.0), col + dither);

      gl_FragColor = vec4(col, texel.a);
    }
  `
};

export interface RenderFeatureStats {
  realisticLighting: boolean;
  motionBlur: boolean;
  /** Allocated resources (false when the features are off). */
  prepassAllocated: boolean;
  aoAllocated: boolean;
  motionBlurPassAllocated: boolean;
  /** What ran on the last frame. */
  lastFramePrepass: boolean;
  lastFrameBlur: boolean;
  prepassFrames: number;
  blurFrames: number;
}

export interface CinematicRenderPipeline {
  readonly isPostEnabled: boolean;
  /** `sceneMoving`: pieces, fragments or debris moved this frame (drives motion blur and AO refresh). */
  renderFrame: (elapsedTime?: number, sceneMoving?: boolean) => void;
  /** AO + highlight roll-off (the lights and bounce live in RealisticLightingRig). No-op on software GL. */
  setRealisticLighting: (enabled: boolean) => void;
  /** Allocates or disposes the motion blur pass. No-op on software GL. */
  setMotionBlur: (enabled: boolean, intensity: number) => void;
  getFeatureStats: () => RenderFeatureStats;
  resize: (width: number, height: number, pixelRatio: number) => void;
  dispose: () => void;
}

/**
 * Hardware-adaptive rendering pipeline:
 * - On real GPU: HDR HalfFloat MSAA EffectComposer -> subtle calibrated UnrealBloomPass
 *   (high threshold so only flames, embers, stained glass & sparks bloom) -> Filmic vignette/dither -> OutputPass
 * - On software WebGL (SwiftShader/llvmpipe): falls back directly to renderer.render(scene, camera)
 *   for fast, responsive headless and low-end execution.
 */
export function createCinematicRenderPipeline(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  camera: THREE.PerspectiveCamera,
  isSoftwareGl: boolean
): CinematicRenderPipeline {
  if (isSoftwareGl) {
    return {
      isPostEnabled: false,
      renderFrame() {
        renderer.render(scene, camera);
      },
      setRealisticLighting() {
        // Software WebGL always uses the core path
      },
      setMotionBlur() {
        // Software WebGL always uses the core path
      },
      getFeatureStats: () => ({
        realisticLighting: false,
        motionBlur: false,
        prepassAllocated: false,
        aoAllocated: false,
        motionBlurPassAllocated: false,
        lastFramePrepass: false,
        lastFrameBlur: false,
        prepassFrames: 0,
        blurFrames: 0
      }),
      resize() {
        // Renderer handles resize directly
      },
      dispose() {
        // Nothing extra allocated
      }
    };
  }

  const width = Math.max(1, window.innerWidth);
  const height = Math.max(1, window.innerHeight);
  const pixelRatio = renderer.getPixelRatio();

  const renderTarget = new THREE.WebGLRenderTarget(
    Math.floor(width * pixelRatio),
    Math.floor(height * pixelRatio),
    {
      type: THREE.HalfFloatType,
      samples: renderer.capabilities.isWebGL2 ? 4 : 0
    }
  );

  const composer = new EffectComposer(renderer, renderTarget);
  composer.setPixelRatio(pixelRatio);
  composer.setSize(width, height);

  const renderPass = new RenderPass(scene, camera);
  composer.addPass(renderPass);

  const bloomPass = new UnrealBloomPass(
    new THREE.Vector2(width, height),
    POST_PROCESS_CONFIG.bloomStrength,
    POST_PROCESS_CONFIG.bloomRadius,
    POST_PROCESS_CONFIG.bloomThreshold
  );
  composer.addPass(bloomPass);

  const filmPass = new ShaderPass(FilmicVignetteShader);
  composer.addPass(filmPass);

  const outputPass = new OutputPass();
  composer.addPass(outputPass);

  // ---- Realistic Lighting AO and motion blur: created on demand, disposed when off ----
  let lightingOn = false;
  let blurOn = false;
  let blurShutter = 0;
  let prepass: GeometryPrepass | null = null;
  let ao: ScreenSpaceAO | null = null;
  let blurPass: MotionBlurPass | null = null;
  let aoDirty = true;
  let frameId = 0;
  let hasPrevViewProj = false;
  const prevViewProj = new THREE.Matrix4();
  const viewProj = new THREE.Matrix4();
  const bufferSize = new THREE.Vector2();
  const stats = { lastFramePrepass: false, lastFrameBlur: false, prepassFrames: 0, blurFrames: 0 };
  // Board centre, corners and piece-head height: camera motion is measured where the game is
  const cameraProbePoints = [
    new THREE.Vector3(0, 0.78, 0),
    new THREE.Vector3(-1.36, 0.78, -1.36),
    new THREE.Vector3(1.36, 0.78, -1.36),
    new THREE.Vector3(-1.36, 0.78, 1.36),
    new THREE.Vector3(1.36, 0.78, 1.36),
    new THREE.Vector3(0, 1.25, 0)
  ];

  const syncPrepassAllocation = () => {
    const needed = lightingOn || blurOn;
    if (needed && !prepass) {
      prepass = new GeometryPrepass();
      aoDirty = true;
      hasPrevViewProj = false;
    } else if (!needed && prepass) {
      prepass.dispose();
      prepass = null;
    }
  };

  const applyFilmUniforms = () => {
    filmPass.uniforms.uRolloff.value = lightingOn ? REALISTIC_LIGHTING_CONFIG.rolloff : 0;
    const aoReady = lightingOn && ao !== null && ao.hasResult;
    filmPass.uniforms.uAO.value = aoReady ? AO_CONFIG.strength : 0;
    filmPass.uniforms.tAO.value = aoReady && ao ? ao.texture : null;
  };

  return {
    isPostEnabled: true,
    renderFrame(elapsedTime = 0, sceneMoving = false) {
      filmPass.uniforms.uTime.value = elapsedTime;
      frameId++;
      stats.lastFramePrepass = false;
      stats.lastFrameBlur = false;
      if (prepass) {
        camera.updateMatrixWorld();
        viewProj.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
        renderer.getDrawingBufferSize(bufferSize);
        const cameraMotionPx = hasPrevViewProj
          ? maxScreenDisplacementPx(prevViewProj, viewProj, cameraProbePoints, bufferSize.x, bufferSize.y)
          : 0;
        const runBlur =
          blurPass !== null &&
          prepass.ok &&
          shouldRunMotionBlur({ enabled: blurOn, intensity: blurShutter, sceneMoving, cameraMotionPx });
        if (prepass.setSize(bufferSize.x, bufferSize.y)) aoDirty = true;
        const refreshAo = lightingOn && ao !== null && (aoDirty || sceneMoving || cameraMotionPx > 0.05);
        if (runBlur || refreshAo) {
          prepass.render(renderer, scene, camera, runBlur && hasPrevViewProj ? prevViewProj : viewProj, frameId);
          stats.lastFramePrepass = true;
          stats.prepassFrames++;
          if (refreshAo && ao && prepass.ok) {
            ao.update(renderer, prepass, camera);
            aoDirty = false;
          }
        }
        if (blurPass) {
          blurPass.enabled = runBlur;
          blurPass.shutter = blurShutter;
          if (runBlur) {
            stats.lastFrameBlur = true;
            stats.blurFrames++;
          }
        }
        prevViewProj.copy(viewProj);
        hasPrevViewProj = true;
        applyFilmUniforms();
      }
      composer.render();
    },
    setRealisticLighting(enabled) {
      if (enabled === lightingOn) return;
      lightingOn = enabled;
      if (enabled) {
        ao = new ScreenSpaceAO();
        aoDirty = true;
      } else if (ao) {
        ao.dispose();
        ao = null;
      }
      syncPrepassAllocation();
      applyFilmUniforms();
    },
    setMotionBlur(enabled, intensity) {
      blurShutter = shutterForIntensity(intensity);
      if (enabled === blurOn) return;
      blurOn = enabled;
      syncPrepassAllocation();
      if (enabled && prepass && !blurPass) {
        blurPass = new MotionBlurPass(prepass);
        blurPass.enabled = false;
        composer.insertPass(blurPass, 1); // right after the scene render, before bloom
      } else if (!enabled && blurPass) {
        composer.removePass(blurPass);
        blurPass.dispose();
        blurPass = null;
      }
      if (!prepass) hasPrevViewProj = false;
    },
    getFeatureStats: () => ({
      realisticLighting: lightingOn,
      motionBlur: blurOn,
      prepassAllocated: prepass !== null,
      aoAllocated: ao !== null,
      motionBlurPassAllocated: blurPass !== null,
      ...stats
    }),
    resize(nextW, nextH, nextDpr) {
      composer.setPixelRatio(nextDpr);
      composer.setSize(Math.max(1, nextW), Math.max(1, nextH));
    },
    dispose() {
      blurPass?.dispose();
      ao?.dispose();
      prepass?.dispose();
      bloomPass.dispose();
      renderTarget.dispose();
      composer.dispose();
    }
  };
}
