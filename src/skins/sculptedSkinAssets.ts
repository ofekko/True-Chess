/**
 * Runtime loading for the sculpted chess set: one shared geometry GLB plus lazily loaded, ref-counted
 * per-finish textures/materials. Nothing loads until a sculpted board or piece skin is selected.
 */
import * as THREE from 'three';
import type { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import {
  SCULPTED_AO_URL,
  SCULPTED_BOARD_NODE,
  SCULPTED_GEOMETRY_URL,
  getSculptedFinish,
  sculptedPieceNodeName,
  type SculptedFinishId,
  type SculptedPieceType,
  type SculptedSide,
} from './skinRegistry.ts';

const PIECE_TYPES: SculptedPieceType[] = ['pawn', 'rook', 'knight', 'bishop', 'queen', 'king'];

export interface SculptedGeometry {
  board: THREE.BufferGeometry;
  /** Keyed by sculptedPieceNodeName(type, side). */
  pieces: Record<string, THREE.BufferGeometry>;
}

let geometryPromise: Promise<SculptedGeometry> | null = null;

/** Loads sculpted-set.glb once (geometry only; it carries no images). A failed load can be retried. */
export function loadSculptedGeometry(loader: GLTFLoader): Promise<SculptedGeometry> {
  if (!geometryPromise) {
    geometryPromise = (async () => {
      const res = await fetch(SCULPTED_GEOMETRY_URL);
      if (!res.ok) throw new Error('Failed to fetch sculpted-set.glb (' + res.status + ')');
      const buf = await res.arrayBuffer();
      const gltf = await new Promise<{ scene: THREE.Object3D }>((resolve, reject) => loader.parse(buf, '', resolve, reject));
      const pick = (name: string): THREE.BufferGeometry => {
        const node = gltf.scene.getObjectByName(name) as THREE.Mesh | undefined;
        if (!node || !node.isMesh) throw new Error('sculpted-set.glb is missing "' + name + '"');
        return node.geometry;
      };
      const pieces: Record<string, THREE.BufferGeometry> = {};
      for (const type of PIECE_TYPES) {
        for (const side of ['w', 'b'] as SculptedSide[]) {
          const name = sculptedPieceNodeName(type, side);
          pieces[name] = pick(name);
        }
      }
      return { board: pick(SCULPTED_BOARD_NODE), pieces };
    })().catch((err) => {
      geometryPromise = null;
      throw err;
    });
  }
  return geometryPromise;
}

export interface SculptedFinishMaterial {
  id: SculptedFinishId;
  /** One material per finish: the atlas holds the light and dark regions, the mesh's UVs pick the side. */
  material: THREE.MeshStandardMaterial;
}

interface Entry {
  refs: number;
  promise: Promise<SculptedFinishMaterial>;
  value: SculptedFinishMaterial | null;
  textures: THREE.Texture[];
}

/**
 * Ref-counted cache of finish materials. The board and the piece set acquire a finish independently;
 * when the last user releases it, its textures and material are disposed.
 */
export class SculptedFinishCache {
  private readonly entries = new Map<SculptedFinishId, Entry>();
  private readonly loader = new THREE.TextureLoader();
  private aoPromise: Promise<THREE.Texture | null> | null = null;
  private aoTexture: THREE.Texture | null = null;

  constructor(private readonly anisotropy: number) {}

  private loadTexture(url: string, srgb: boolean): Promise<THREE.Texture> {
    return new Promise((resolve, reject) => {
      this.loader.load(
        url,
        (tex) => {
          tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
          tex.flipY = false; // glTF UV convention
          tex.anisotropy = this.anisotropy;
          resolve(tex);
        },
        undefined,
        () => reject(new Error('Failed to load ' + url))
      );
    });
  }

  private optional(url: string): Promise<THREE.Texture | null> {
    return this.loadTexture(url, false).catch((err) => {
      console.warn('Sculpted skin texture warning:', err);
      return null;
    });
  }

  private loadAo(): Promise<THREE.Texture | null> {
    if (!this.aoPromise) this.aoPromise = this.optional(SCULPTED_AO_URL).then((t) => (this.aoTexture = t));
    return this.aoPromise;
  }

  acquire(id: SculptedFinishId): Promise<SculptedFinishMaterial> {
    const existing = this.entries.get(id);
    if (existing) {
      existing.refs++;
      return existing.promise;
    }
    const f = getSculptedFinish(id);
    const entry: Entry = { refs: 1, value: null, textures: [], promise: null as unknown as Promise<SculptedFinishMaterial> };
    entry.promise = (async () => {
      // The albedo is required; normal/roughness/AO are refinements and degrade gracefully.
      const [map, normalMap, roughnessMap, aoMap] = await Promise.all([
        this.loadTexture(f.albedo, true),
        this.optional(f.normal),
        this.optional(f.roughness),
        this.loadAo(),
      ]);
      entry.textures = [map, normalMap, roughnessMap].filter((t): t is THREE.Texture => t !== null);
      const material = new THREE.MeshStandardMaterial({
        name: 'sculpted-' + id,
        color: 0xffffff,
        map,
        normalMap,
        // glTF-convention normal map on geometry without tangents (matches GLTFLoader's handling)
        normalScale: new THREE.Vector2(1, -1),
        roughnessMap,
        roughness: roughnessMap ? 1 : 0.45,
        metalness: f.metalness,
        aoMap,
        aoMapIntensity: aoMap ? 1 : 0,
        envMapIntensity: f.envMapIntensity,
      });
      entry.value = { id, material };
      if (entry.refs <= 0) this.disposeEntry(id, entry);
      return entry.value;
    })().catch((err) => {
      entry.textures.forEach((t) => t.dispose());
      this.entries.delete(id);
      throw err;
    });
    this.entries.set(id, entry);
    return entry.promise;
  }

  release(id: SculptedFinishId): void {
    const entry = this.entries.get(id);
    if (!entry) return;
    entry.refs--;
    if (entry.refs <= 0 && entry.value) this.disposeEntry(id, entry);
  }

  private disposeEntry(id: SculptedFinishId, entry: Entry): void {
    this.entries.delete(id);
    entry.textures.forEach((t) => t.dispose());
    entry.value?.material.dispose();
    if (this.entries.size === 0 && this.aoTexture) {
      this.aoTexture.dispose();
      this.aoTexture = null;
      this.aoPromise = null;
    }
  }

  /** For diagnostics/tests: finishes currently held. */
  liveFinishes(): SculptedFinishId[] {
    return [...this.entries.keys()];
  }
}
