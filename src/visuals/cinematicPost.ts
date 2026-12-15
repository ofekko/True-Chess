import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { POST_PROCESS_CONFIG } from './visualConfig';

const FilmicVignetteShader = {
  uniforms: {
    tDiffuse: { value: null },
    uVignetteDarkness: { value: POST_PROCESS_CONFIG.vignetteDarkness },
    uVignetteOffset: { value: POST_PROCESS_CONFIG.vignetteOffset },
    uContrast: { value: POST_PROCESS_CONFIG.contrast },
    uGrainAmount: { value: POST_PROCESS_CONFIG.grainAmount },
    uTime: { value: 0 }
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
    varying vec2 vUv;

    float filmHash(vec2 co) {
      return fract(sin(dot(co, vec2(12.9898, 78.233)) + fract(uTime) * 43.17) * 43758.5453);
    }

    void main() {
      vec4 texel = texture2D(tDiffuse, vUv);
      vec3 col = clamp(texel.rgb, vec3(0.0), vec3(64.0));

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

export interface CinematicRenderPipeline {
  readonly isPostEnabled: boolean;
  renderFrame: (elapsedTime?: number) => void;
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

  return {
    isPostEnabled: true,
    renderFrame(elapsedTime = 0) {
      filmPass.uniforms.uTime.value = elapsedTime;
      composer.render();
    },
    resize(nextW, nextH, nextDpr) {
      composer.setPixelRatio(nextDpr);
      composer.setSize(Math.max(1, nextW), Math.max(1, nextH));
    },
    dispose() {
      bloomPass.dispose();
      renderTarget.dispose();
      composer.dispose();
    }
  };
}
