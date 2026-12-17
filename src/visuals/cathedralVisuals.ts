import * as THREE from 'three';
import {
  computeContactShadowTransform,
  generateStonePbrBuffers,
  type StoneMaterialKind
} from './visualConfig';

export interface PiecePbrMaterialSet {
  whitePieceMat: THREE.MeshStandardMaterial;
  blackPieceMat: THREE.MeshStandardMaterial;
  goldTrimMat: THREE.MeshStandardMaterial;
  forgedSteelMat: THREE.MeshStandardMaterial;
  lightSqMat: THREE.MeshStandardMaterial;
  darkSqMat: THREE.MeshStandardMaterial;
  textures: THREE.Texture[];
}

function makeDataTexture(
  bytes: Uint8Array<ArrayBuffer>,
  size: number,
  isColor: boolean,
  repeat: number,
  anisotropy: number
): THREE.DataTexture {
  const tex = new THREE.DataTexture(bytes, size, size, THREE.RGBAFormat);
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeat, repeat);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = anisotropy;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Injects subtle world-space natural stone veining variation + cavity/crevice micro-occlusion
 * onto sculpted piece and board tile materials so carved reliefs and square seams gain tactile depth.
 */
function applySculptedStonePbrShader(
  mat: THREE.MeshStandardMaterial,
  options: {
    cacheKey: string;
    veinStrength: number;
    cavityStrength: number;
    isBoardTile?: boolean;
    tileSize?: number;
  }
): void {
  mat.customProgramCacheKey = () => options.cacheKey;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uVeinStrength = { value: options.veinStrength };
    shader.uniforms.uCavityStrength = { value: options.cavityStrength };
    shader.uniforms.uTileSize = { value: options.tileSize ?? 0.34 };

    shader.vertexShader = shader.vertexShader.replace(
      '#include <common>',
      `#include <common>
      varying vec3 vPieceWorldPos;
      varying vec3 vPieceLocalPos;
      varying vec3 vPieceLocalNormal;`
    );
    shader.vertexShader = shader.vertexShader.replace(
      '#include <worldpos_vertex>',
      `#include <worldpos_vertex>
      vPieceLocalPos = transformed;
      vPieceLocalNormal = length(normal) > 1e-5 ? normalize(normal) : vec3(0.0, 1.0, 0.0);
      vPieceWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`
    );

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <common>',
      `#include <common>
      varying vec3 vPieceWorldPos;
      varying vec3 vPieceLocalPos;
      varying vec3 vPieceLocalNormal;
      uniform float uVeinStrength;
      uniform float uCavityStrength;
      uniform float uTileSize;

      float pieceHash3(vec3 p) {
        p = fract(p * vec3(443.897, 441.423, 437.195));
        p += dot(p, p.yzx + 19.19);
        return fract((p.x + p.y) * p.z);
      }

      float pieceNoise3(vec3 p) {
        vec3 i = floor(p);
        vec3 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(
            mix(pieceHash3(i), pieceHash3(i + vec3(1.0, 0.0, 0.0)), f.x),
            mix(pieceHash3(i + vec3(0.0, 1.0, 0.0)), pieceHash3(i + vec3(1.0, 1.0, 0.0)), f.x),
            f.y
          ),
          mix(
            mix(pieceHash3(i + vec3(0.0, 0.0, 1.0)), pieceHash3(i + vec3(1.0, 0.0, 1.0)), f.x),
            mix(pieceHash3(i + vec3(0.0, 1.0, 1.0)), pieceHash3(i + vec3(1.0, 1.0, 1.0)), f.x),
            f.y
          ),
          f.z
        );
      }`
    );

    const tileBlockChunk = options.isBoardTile
      ? `
        // Subtle per-stone-slab variation across the 8x8 chessboard so adjacent tiles feel uniquely quarried
        vec2 sqId = floor((vPieceWorldPos.xz + uTileSize * 4.0) / max(0.05, uTileSize));
        float slabSeed = pieceHash3(vec3(sqId, 3.7));
        float slabTone = mix(0.93, 1.06, slabSeed);
        vec2 slabOffset = vec2(slabSeed * 1.7, fract(slabSeed * 7.13) * 1.7);
        float worldVein = pieceNoise3(vec3((vPieceWorldPos.xz + slabOffset) * 5.2, slabSeed * 4.0));
        diffuseColor.rgb *= slabTone * mix(0.92, 1.06, worldVein);
        roughnessFactor = clamp(roughnessFactor + (0.5 - worldVein) * 0.08, 0.08, 0.96);
      `
      : `
        // Subtle seamless 3D marble variation & pedestal/crevice darkening on sculpted statues
        float n3 = pieceNoise3(vPieceLocalPos * 2.4 + vec3(1.3, 0.7, 2.1));
        float veinBase = max(1e-4, 1.0 - abs(sin((vPieceLocalPos.x * 2.1 + vPieceLocalPos.y * 1.4 + n3 * 2.6) * 3.14159)));
        float vein3 = pow(veinBase, 4.0);
        diffuseColor.rgb *= mix(1.0 - uVeinStrength * 0.14, 1.0 + uVeinStrength * 0.06, n3);
        diffuseColor.rgb *= mix(1.0, 0.80, vein3 * uVeinStrength);
        // Subtle upward-facing dust/polish modulation & carved under-fold cavity AO
        float upward = clamp(vPieceLocalNormal.y * 0.5 + 0.5, 0.0, 1.0);
        float pedestalFade = smoothstep(0.0, 0.14, vPieceLocalPos.y);
        float statueAO = mix(1.0 - uCavityStrength * 0.34, 1.0, upward * 0.65 + pedestalFade * 0.35);
        diffuseColor.rgb *= statueAO;
        roughnessFactor = clamp(roughnessFactor + (1.0 - statueAO) * 0.22 - vein3 * 0.04, 0.12, 0.96);
      `;

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <roughnessmap_fragment>',
      `#include <roughnessmap_fragment>
      ${tileBlockChunk}`
    );

    if (!options.isBoardTile) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
        float envOcc = clamp(0.76 + 0.24 * clamp(vPieceLocalNormal.y * 0.5 + 0.5, 0.0, 1.0), 0.65, 1.0);
        reflectedLight.indirectDiffuse *= envOcc;
        reflectedLight.indirectSpecular *= envOcc;`
      );
    }
  };
  mat.needsUpdate = true;
}

export function createPieceAndBoardPbrMaterials(
  maxAnisotropy: number,
  tileSize = 0.34,
  isSoftwareGl = false
): PiecePbrMaterialSet {
  const texSize = isSoftwareGl ? 128 : 256;
  const aniso = isSoftwareGl ? 1 : Math.min(8, Math.max(2, maxAnisotropy || 4));
  const textures: THREE.Texture[] = [];

  const buildMaps = (kind: StoneMaterialKind, repeat: number) => {
    const buf = generateStonePbrBuffers(kind, texSize);
    const map = makeDataTexture(buf.albedo, buf.size, true, repeat, aniso);
    const normalMap = makeDataTexture(buf.normal, buf.size, false, repeat, aniso);
    const roughnessMap = makeDataTexture(buf.roughness, buf.size, false, repeat, aniso);
    textures.push(map, normalMap, roughnessMap);
    return { map, normalMap, roughnessMap };
  };

  const whiteMaps = buildMaps('white-marble', 2);
  const blackMaps = buildMaps('black-obsidian', 2);
  const lightTileMaps = buildMaps('white-tile', 1);
  const darkTileMaps = buildMaps('black-tile', 1);
  const goldMaps = buildMaps('gilded-gold', 2);
  const steelMaps = buildMaps('forged-steel', 2);

  const createStoneMat = (
    stdParams: THREE.MeshStandardMaterialParameters,
    physExtras: THREE.MeshPhysicalMaterialParameters
  ): THREE.MeshStandardMaterial => {
    if (isSoftwareGl) {
      return new THREE.MeshStandardMaterial(stdParams);
    }
    return new THREE.MeshPhysicalMaterial({ ...stdParams, ...physExtras });
  };

  const whitePieceMat = createStoneMat(
    {
      color: 0xffffff,
      map: whiteMaps.map,
      normalMap: whiteMaps.normalMap,
      normalScale: new THREE.Vector2(0.42, 0.42),
      roughnessMap: whiteMaps.roughnessMap,
      roughness: 1.0,
      metalness: 0.02,
      envMapIntensity: 0.68
    },
    { clearcoat: 0.24, clearcoatRoughness: 0.36, ior: 1.52 }
  );

  const blackPieceMat = createStoneMat(
    {
      color: 0xffffff,
      map: blackMaps.map,
      normalMap: blackMaps.normalMap,
      normalScale: new THREE.Vector2(0.45, 0.45),
      roughnessMap: blackMaps.roughnessMap,
      roughness: 1.0,
      metalness: 0.14,
      envMapIntensity: 0.88
    },
    { clearcoat: 0.42, clearcoatRoughness: 0.22, ior: 1.56 }
  );

  const goldTrimMat = createStoneMat(
    {
      color: 0xffffff,
      map: goldMaps.map,
      normalMap: goldMaps.normalMap,
      normalScale: new THREE.Vector2(0.16, 0.16),
      roughnessMap: goldMaps.roughnessMap,
      roughness: 1.0,
      metalness: 0.90,
      envMapIntensity: 1.08
    },
    { clearcoat: 0.16, clearcoatRoughness: 0.28 }
  );

  const forgedSteelMat = createStoneMat(
    {
      color: 0xffffff,
      map: steelMaps.map,
      normalMap: steelMaps.normalMap,
      normalScale: new THREE.Vector2(0.28, 0.28),
      roughnessMap: steelMaps.roughnessMap,
      roughness: 1.0,
      metalness: 0.92,
      envMapIntensity: 1.16
    },
    { clearcoat: 0.12, clearcoatRoughness: 0.25 }
  );

  const lightSqMat = createStoneMat(
    {
      color: 0xffffff,
      map: lightTileMaps.map,
      normalMap: lightTileMaps.normalMap,
      normalScale: new THREE.Vector2(0.26, 0.26),
      roughnessMap: lightTileMaps.roughnessMap,
      roughness: 1.0,
      metalness: 0.03,
      envMapIntensity: 0.78
    },
    { clearcoat: 0.34, clearcoatRoughness: 0.20, ior: 1.52 }
  );

  const darkSqMat = createStoneMat(
    {
      color: 0xffffff,
      map: darkTileMaps.map,
      normalMap: darkTileMaps.normalMap,
      normalScale: new THREE.Vector2(0.28, 0.28),
      roughnessMap: darkTileMaps.roughnessMap,
      roughness: 1.0,
      metalness: 0.12,
      envMapIntensity: 0.94
    },
    { clearcoat: 0.46, clearcoatRoughness: 0.16, ior: 1.56 }
  );

  if (!isSoftwareGl) {
    applySculptedStonePbrShader(whitePieceMat, {
      cacheKey: 'white-marble-statue-v1',
      veinStrength: 0.85,
      cavityStrength: 0.72
    });
    applySculptedStonePbrShader(blackPieceMat, {
      cacheKey: 'black-obsidian-statue-v1',
      veinStrength: 0.75,
      cavityStrength: 0.62
    });
    applySculptedStonePbrShader(lightSqMat, {
      cacheKey: 'board-light-tile-v1',
      veinStrength: 0.6,
      cavityStrength: 0.3,
      isBoardTile: true,
      tileSize
    });
    applySculptedStonePbrShader(darkSqMat, {
      cacheKey: 'board-dark-tile-v1',
      veinStrength: 0.6,
      cavityStrength: 0.3,
      isBoardTile: true,
      tileSize
    });
  }

  return {
    whitePieceMat,
    blackPieceMat,
    goldTrimMat,
    forgedSteelMat,
    lightSqMat,
    darkSqMat,
    textures
  };
}

/**
 * Enhances Gothic stained glass (North Rose, side Lancets, and South Amber Narthex)
 * with subtle radial jewel luminance variation and leaded tracery grid lines
 * so backlit glass reads like leaded cathedral glass rather than a flat solid surface.
 */
export function applyStainedGlassRealismShader(
  mat: THREE.MeshStandardMaterial,
  isAmber: boolean,
  isSoftwareGl = false
): void {
  if (isSoftwareGl || !mat || mat.userData.hasStainedGlassShader) return;
  mat.userData.hasStainedGlassShader = true;
  mat.customProgramCacheKey = () => (isAmber ? 'cathedral-amber-glass-v1' : 'cathedral-cool-glass-v1');

  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace(
      '#include <common>',
      `#include <common>
      varying vec3 vGlassWorldPos;`
    );
    shader.vertexShader = shader.vertexShader.replace(
      '#include <worldpos_vertex>',
      `#include <worldpos_vertex>
      vGlassWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`
    );

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <common>',
      `#include <common>
      varying vec3 vGlassWorldPos;`
    );

    const jewelPalette = isAmber
      ? `
        vec3 jewelA = vec3(1.12, 0.68, 0.22);
        vec3 jewelB = vec3(0.95, 0.42, 0.12);
      `
      : `
        vec3 jewelA = vec3(0.46, 0.72, 1.15);
        vec3 jewelB = vec3(0.70, 0.44, 0.98);
      `;

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <emissivemap_fragment>',
      `#include <emissivemap_fragment>
      {
        ${jewelPalette}
        // Subtle leaded-glass diamond lattice & vertical lancet mullion modulation
        vec2 gCoord = vec2(vGlassWorldPos.x + vGlassWorldPos.z * 0.5, vGlassWorldPos.y);
        float leadX = abs(fract(gCoord.x * 5.5) - 0.5);
        float leadY = abs(fract(gCoord.y * 4.2) - 0.5);
        float diagA = abs(fract((gCoord.x + gCoord.y) * 3.8) - 0.5);
        float diagB = abs(fract((gCoord.x - gCoord.y) * 3.8) - 0.5);
        float leadMask = smoothstep(0.035, 0.09, min(min(leadX, leadY), min(diagA, diagB)));
        float heightGrad = smoothstep(1.8, 7.6, vGlassWorldPos.y);
        float jewelCell = fract(sin(dot(floor(gCoord * 3.8), vec2(12.9898, 78.233))) * 43758.5453);
        vec3 tint = mix(jewelA, jewelB, jewelCell * 0.55);
        totalEmissiveRadiance *= tint * mix(0.68, 1.24, heightGrad) * mix(0.28, 1.0, leadMask);
      }`
    );
  };
  mat.needsUpdate = true;
}

/**
 * Generates an improved procedural cathedral PMREM environment map (used on startup
 * and as software fallback), and supports baking a real 1-time CubeCamera reflection probe
 * once the cathedral geometry and lighting are loaded on GPU.
 */
export function createEnhancedCathedralPMREM(renderer: THREE.WebGLRenderer): THREE.Texture {
  const pmremGen = new THREE.PMREMGenerator(renderer);
  pmremGen.compileEquirectangularShader();
  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color(0x11131a);

  const boxGeo = new THREE.BoxGeometry(1, 1, 1);
  const mats: THREE.Material[] = [];
  const addPanel = (colorHex: number, intensity: number, pos: [number, number, number], scl: [number, number, number]) => {
    const mat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(colorHex).multiplyScalar(intensity)
    });
    mats.push(mat);
    const m = new THREE.Mesh(boxGeo, mat);
    m.position.set(pos[0], pos[1], pos[2]);
    m.scale.set(scl[0], scl[1], scl[2]);
    envScene.add(m);
  };

  // Cool North Rose Window & upper clerestory sky bounce
  addPanel(0x9bc4ff, 3.1, [0, 8.8, -14.0], [9.5, 3.2, 1.5]);
  addPanel(0x7ca9f2, 2.1, [0, 12.0, -4.0], [7.0, 1.2, 14.0]);
  // Warm South Narthex amber window
  addPanel(0xffbb66, 2.8, [0, 8.8, 14.0], [9.5, 3.2, 1.5]);
  // Side aisle lancets (cool skylight bounce)
  addPanel(0x88b0eb, 2.0, [-9.0, 6.2, 0.0], [1.2, 4.8, 18.0]);
  addPanel(0x88b0eb, 2.0, [9.0, 6.2, 0.0], [1.2, 4.8, 18.0]);
  // Twin fiery cauldron reflections at +/- X
  addPanel(0xff8c2e, 4.6, [-4.1, 1.6, 0.0], [2.1, 2.4, 3.4]);
  addPanel(0xff8c2e, 4.6, [4.1, 1.6, 0.0], [2.1, 2.4, 3.4]);
  // Warm limestone nave floor bounce
  addPanel(0x524538, 0.85, [0, -4.0, 0.0], [18.0, 1.0, 26.0]);

  const envTex = pmremGen.fromScene(envScene, 0.038).texture;
  boxGeo.dispose();
  for (const m of mats) m.dispose();
  pmremGen.dispose();
  return envTex;
}

/**
 * Bakes a 1-time real-scene CubeCamera environment probe from above the Obsidian Altar
 * so metallic trim, steel weapons, polished marble, and dark obsidian squares reflect the
 * actual cathedral architecture, stained glass, and twin fire cauldrons.
 */
export function bakeCathedralReflectionProbe(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  probePos = new THREE.Vector3(0, 1.42, 0)
): THREE.Texture | null {
  try {
    const cubeRT = new THREE.WebGLCubeRenderTarget(256, {
      type: THREE.HalfFloatType,
      generateMipmaps: true,
      minFilter: THREE.LinearMipmapLinearFilter
    });
    const cubeCam = new THREE.CubeCamera(0.45, 42.0, cubeRT);
    cubeCam.position.copy(probePos);

    const prevBg = scene.background;
    const prevEnvInt = scene.environmentIntensity;
    scene.environmentIntensity = 0.35;
    cubeCam.update(renderer, scene);
    scene.background = prevBg;
    scene.environmentIntensity = prevEnvInt;

    const pmrem = new THREE.PMREMGenerator(renderer);
    pmrem.compileCubemapShader();
    const envTex = pmrem.fromCubemap(cubeRT.texture).texture;
    cubeRT.dispose();
    pmrem.dispose();
    return envTex;
  } catch {
    return null;
  }
}

export interface ContactShadowPool {
  group: THREE.Group;
  sync: (
    pieces: Array<{ type: string; mesh: THREE.Object3D | null }>,
    boardSurfaceY: number
  ) => void;
  dispose: () => void;
}

function createRadialContactShadowTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const half = size * 0.5;
    const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
    grad.addColorStop(0.0, 'rgba(3, 4, 9, 0.95)');
    grad.addColorStop(0.56, 'rgba(4, 5, 11, 0.66)');
    grad.addColorStop(0.80, 'rgba(5, 6, 12, 0.26)');
    grad.addColorStop(1.0, 'rgba(6, 7, 14, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Pooled soft radial contact-shadow discs grounding every chess statue onto the altar tiles
 * with zero per-frame object allocations and graceful attenuation during knight jumps.
 */
export function createPieceContactShadowPool(maxPieces = 34): ContactShadowPool {
  const group = new THREE.Group();
  group.name = 'piece-contact-shadows';
  const tex = createRadialContactShadowTexture();
  const geo = new THREE.CircleGeometry(0.215, 24);
  geo.rotateX(-Math.PI / 2);

  const pool: THREE.Mesh<THREE.CircleGeometry, THREE.MeshBasicMaterial>[] = [];
  for (let i = 0; i < maxPieces; i++) {
    const mat = new THREE.MeshBasicMaterial({
      map: tex,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1
    });
    const disc = new THREE.Mesh(geo, mat);
    disc.visible = false;
    disc.castShadow = false;
    disc.receiveShadow = false;
    disc.renderOrder = 2;
    group.add(disc);
    pool.push(disc);
  }

  return {
    group,
    sync(pieces, boardSurfaceY) {
      let used = 0;
      for (let i = 0; i < pieces.length && used < pool.length; i++) {
        const p = pieces[i];
        const disc = pool[used];
        if (!p || !p.mesh || !p.mesh.visible || !p.mesh.parent) continue;
        const st = computeContactShadowTransform(p.mesh.position.y, boardSurfaceY, p.type, true);
        disc.visible = st.visible;
        if (st.visible) {
          disc.position.set(p.mesh.position.x, st.y, p.mesh.position.z);
          disc.scale.set(st.scale, 1, st.scale);
          disc.material.opacity = st.opacity;
          used++;
        }
      }
      for (let i = used; i < pool.length; i++) {
        pool[i].visible = false;
      }
    },
    dispose() {
      geo.dispose();
      tex.dispose();
      for (const m of pool) m.material.dispose();
    }
  };
}

export interface CathedralAtmosphereSystem {
  group: THREE.Group;
  update: (dt: number, elapsedTotal: number) => void;
  dispose: () => void;
}

/**
 * Adds subtle volumetric window light shafts + zero-GC pooled floating cathedral dust motes
 * and rising brazier embers catching the sanctum light.
 */
export function createCathedralAtmosphere(
  scene: THREE.Scene,
  isSoftwareGl: boolean
): CathedralAtmosphereSystem {
  const group = new THREE.Group();
  group.name = 'cathedral-atmosphere';

  const disposables: Array<{ dispose: () => void }> = [];

  // 1. Subtle Volumetric Window Light Shafts (Fresnel-edge faded additive cones)
  const createShaftMaterial = (colorHex: number, baseOpacity: number) => {
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uColor: { value: new THREE.Color(colorHex) },
        uOpacity: { value: baseOpacity }
      },
      vertexShader: `
        varying vec2 vUv;
        varying vec3 vWorldNormal;
        varying vec3 vWorldPos;
        void main() {
          vUv = uv;
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          vec3 mNrm = mat3(modelMatrix) * normal;
          vWorldNormal = length(mNrm) > 1e-5 ? normalize(mNrm) : vec3(0.0, 1.0, 0.0);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform vec3 uColor;
        uniform float uOpacity;
        varying vec2 vUv;
        varying vec3 vWorldNormal;
        varying vec3 vWorldPos;
        void main() {
          vec3 viewVec = cameraPosition - vWorldPos;
          vec3 V = viewVec * inversesqrt(max(1e-5, dot(viewVec, viewVec)));
          vec3 N = vWorldNormal * inversesqrt(max(1e-5, dot(vWorldNormal, vWorldNormal)));
          float facing = pow(max(1e-4, clamp(abs(dot(N, V)), 0.0, 1.0)), 2.1);
          float lengthFade = smoothstep(0.0, 0.25, vUv.y) * pow(max(1e-4, 1.0 - clamp(vUv.y, 0.0, 1.0)), 1.35);
          float alpha = uOpacity * facing * lengthFade;
          if (alpha < 0.002) discard;
          gl_FragColor = vec4(uColor, alpha);
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide
    });
    disposables.push(mat);
    return mat;
  };

  if (!isSoftwareGl) {
    const shaftGeo = new THREE.ConeGeometry(2.35, 11.5, 24, 1, true);
    shaftGeo.translate(0, -5.75, 0);
    disposables.push(shaftGeo);

    const northRoseShaftMat = createShaftMaterial(0x88b8ff, 0.068);
    const northShaft = new THREE.Mesh(shaftGeo, northRoseShaftMat);
    northShaft.position.set(0, 7.8, -16.8);
    northShaft.rotation.x = 0.56;
    northShaft.renderOrder = 6;
    group.add(northShaft);

    const southAmberShaftMat = createShaftMaterial(0xffb662, 0.062);
    const southShaft = new THREE.Mesh(shaftGeo, southAmberShaftMat);
    southShaft.position.set(0, 7.6, 16.8);
    southShaft.rotation.x = -0.56;
    southShaft.renderOrder = 6;
    group.add(southShaft);

    // Subtle diagonal side-clerestory shafts illuminating the altar flanks
    const sideShaftGeo = new THREE.ConeGeometry(1.45, 8.6, 20, 1, true);
    sideShaftGeo.translate(0, -4.3, 0);
    disposables.push(sideShaftGeo);
    const sideShaftMat = createShaftMaterial(0x98bfff, 0.036);

    for (const [sx, sz] of [
      [-5.2, -4.4],
      [5.2, -4.4],
      [-5.2, 4.4],
      [5.2, 4.4]
    ]) {
      const m = new THREE.Mesh(sideShaftGeo, sideShaftMat);
      m.position.set(sx, 6.2, sz);
      m.rotation.z = sx < 0 ? 0.52 : -0.52;
      m.renderOrder = 6;
      group.add(m);
    }
  }

  // 2. Pooled Drifting Cathedral Dust Motes (zero per-frame GC)
  const moteCount = isSoftwareGl ? 60 : 180;
  const motePositions = new Float32Array(moteCount * 3);
  const motePhases = new Float32Array(moteCount);
  for (let i = 0; i < moteCount; i++) {
    const px = (Math.random() - 0.5) * 10.5;
    const py = 0.65 + Math.random() * 5.2;
    const pz = (Math.random() - 0.5) * 18.0;
    motePositions[i * 3] = px;
    motePositions[i * 3 + 1] = py;
    motePositions[i * 3 + 2] = pz;
    motePhases[i] = Math.random() * Math.PI * 2;
  }
  const moteGeo = new THREE.BufferGeometry();
  const motePosAttr = new THREE.BufferAttribute(motePositions, 3);
  moteGeo.setAttribute('position', motePosAttr);
  moteGeo.setAttribute('aPhase', new THREE.BufferAttribute(motePhases, 1));
  disposables.push(moteGeo);

  // Soft round motes with GPU-only drift/twinkle (uTime); replaces the untextured hard-square PointsMaterial
  const moteMat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uScale: { value: 300 }, // drawing-buffer height / 2, as three's PointsMaterial
      uPixelRatio: { value: 1 },
      uColor: { value: new THREE.Color(0xe6dcc8) },
      uWarmColor: { value: new THREE.Color(0xffb070) },
      uOpacity: { value: 0.56 },
      uSize: { value: 0.034 }
    },
    vertexShader: /* glsl */ `
      attribute float aPhase;
      uniform float uTime;
      uniform float uScale;
      uniform float uPixelRatio;
      uniform float uSize;
      varying float vFade;
      varying float vWarm;
      void main() {
        float ph = aPhase;
        // Same slow drift as before (amp 0.22 / 0.14 / 0.22), now evaluated on the GPU
        vec3 p = position;
        p.x += sin(uTime * 0.28 + ph) * 0.22;
        p.y += sin(uTime * 0.22 + ph * 1.3) * 0.14;
        p.z += cos(uTime * 0.24 + ph * 0.9) * 0.22;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        float depth = max(-mv.z, 0.05);
        // Never let motes blow up into big discs near the lens
        gl_PointSize = clamp(uSize * uScale / depth, 1.5 * uPixelRatio, 6.5 * uPixelRatio);
        // Fade out smoothly as a mote approaches the camera
        float nearFade = smoothstep(0.4, 1.4, depth);
        float twinkle = 0.78 + 0.22 * sin(uTime * (0.7 + fract(ph * 0.37) * 0.6) + ph * 2.3);
        vFade = nearFade * twinkle;
        float dB = min(length(p - vec3(-3.65, 1.1, 0.0)), length(p - vec3(3.65, 1.1, 0.0)));
        vWarm = 1.0 - smoothstep(0.6, 3.0, dB);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform vec3 uWarmColor;
      uniform float uOpacity;
      varying float vFade;
      varying float vWarm;
      void main() {
        float r = length(gl_PointCoord - 0.5) * 2.0;
        if (r >= 1.0) discard;
        // Soft radial falloff (bright core, long soft tail), no square edges
        float a = pow(1.0 - r, 1.45) * (1.0 - smoothstep(0.55, 1.0, r));
        vec3 col = mix(uColor, uWarmColor, vWarm * 0.7);
        col *= 1.0 + 0.8 * pow(1.0 - r, 3.0);
        gl_FragColor = vec4(col, a * vFade * uOpacity);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending
  });
  disposables.push(moteMat);

  const motes = new THREE.Points(moteGeo, moteMat);
  const moteDrawSize = new THREE.Vector2();
  motes.onBeforeRender = (renderer) => {
    renderer.getDrawingBufferSize(moteDrawSize);
    moteMat.uniforms.uScale.value = moteDrawSize.y * 0.5;
    moteMat.uniforms.uPixelRatio.value = renderer.getPixelRatio();
  };
  motes.frustumCulled = false;
  motes.renderOrder = 7;
  group.add(motes);

  // 3. Pooled Rising Twin-Brazier Embers (zero per-frame GC)
  const emberCount = isSoftwareGl ? 16 : 44;
  const emberPositions = new Float32Array(emberCount * 3);
  const emberMeta = new Float32Array(emberCount * 4); // brazierX, age, speedY, radialPhase
  for (let i = 0; i < emberCount; i++) {
    const bx = i % 2 === 0 ? -3.65 : 3.65;
    const age = Math.random();
    emberMeta[i * 4] = bx;
    emberMeta[i * 4 + 1] = age;
    emberMeta[i * 4 + 2] = 0.28 + Math.random() * 0.38;
    emberMeta[i * 4 + 3] = Math.random() * Math.PI * 2;
    emberPositions[i * 3] = bx + Math.cos(emberMeta[i * 4 + 3]) * 0.14;
    emberPositions[i * 3 + 1] = 0.72 + age * 1.45;
    emberPositions[i * 3 + 2] = Math.sin(emberMeta[i * 4 + 3]) * 0.14;
  }
  const emberGeo = new THREE.BufferGeometry();
  const emberPosAttr = new THREE.BufferAttribute(emberPositions, 3);
  emberGeo.setAttribute('position', emberPosAttr);
  disposables.push(emberGeo);

  // Soft radial sprite so embers render as round glows instead of hard squares
  const emberSprite = (() => {
    const c = document.createElement('canvas');
    c.width = c.height = 32;
    const ctx = c.getContext('2d')!;
    const g = ctx.createRadialGradient(16, 16, 0, 16, 16, 16);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.35, 'rgba(255,255,255,0.55)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 32, 32);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.NoColorSpace;
    return t;
  })();
  disposables.push(emberSprite);

  const emberMat = new THREE.PointsMaterial({
    color: 0xffaa44,
    map: emberSprite,
    size: 0.032,
    transparent: true,
    opacity: 0.78,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    sizeAttenuation: true
  });
  disposables.push(emberMat);

  const embers = new THREE.Points(emberGeo, emberMat);
  embers.frustumCulled = false;
  embers.renderOrder = 13;
  group.add(embers);

  scene.add(group);

  return {
    group,
    update(dt, elapsedTotal) {
      moteMat.uniforms.uTime.value = elapsedTotal;

      const eArr = emberPosAttr.array as Float32Array;
      for (let i = 0; i < emberCount; i++) {
        const mIdx = i * 4;
        const bx = emberMeta[mIdx];
        let age = emberMeta[mIdx + 1] + dt * emberMeta[mIdx + 2];
        if (age >= 1.0) age -= Math.floor(age);
        emberMeta[mIdx + 1] = age;
        const phase = emberMeta[mIdx + 3];
        const swirl = age * 4.5 + phase;
        const radius = 0.06 + age * 0.24;
        eArr[i * 3] = bx + Math.cos(swirl + elapsedTotal * 1.4) * radius;
        eArr[i * 3 + 1] = 0.68 + age * 1.65;
        eArr[i * 3 + 2] = Math.sin(swirl * 1.1 - elapsedTotal * 1.2) * radius;
      }
      emberPosAttr.needsUpdate = true;
    },
    dispose() {
      scene.remove(group);
      for (const d of disposables) d.dispose();
    }
  };
}
