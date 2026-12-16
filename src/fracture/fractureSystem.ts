/**
 * Capture fracture for the static Marble skin: builds a fracture source from a piece template, runs the
 * Voronoi fracture (worker), then spawns the capped chunks and drives them with fracturePhysics.
 * Visual only: it never touches game state, move timing, AI scheduling or the camera.
 */
import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {
  fragmentCountForSeed,
  type FractureRequest,
  type FractureResult,
  type FractureSourceArrays,
} from './fractureCore.ts';
import {
  ChunkSimulator,
  DEFAULT_FRACTURE_TUNING,
  createChunkState,
  createSeededRng,
  launchChunk,
  type ChunkState,
  type CylinderObstacle,
  type FractureTuning,
  type Vec3,
} from './fracturePhysics.ts';

/** Global cap on live chunks (two overlapping captures at the per-capture cap). */
export const MAX_ACTIVE_CHUNKS = 40;

export type FractureRunner = (req: FractureRequest) => Promise<FractureResult>;

/**
 * Bakes every visible, non-skinned mesh under `object` into one indexed geometry in `object`'s local
 * space (position/normal/uv), welding duplicate vertices. Returns null when there is nothing rigid to cut.
 */
export function buildFractureSource(object: THREE.Object3D, weldTolerance = 1e-5): FractureSourceArrays | null {
  object.updateMatrixWorld(true);
  const toLocal = object.matrixWorld.clone().invert();
  const parts: THREE.BufferGeometry[] = [];
  let skinned = false;
  object.traverse((child) => {
    const mesh = child as THREE.Mesh;
    if (!mesh.isMesh || !child.visible) return;
    if ((child as THREE.SkinnedMesh).isSkinnedMesh) {
      skinned = true;
      return;
    }
    const src = mesh.geometry;
    const pos = src.getAttribute('position');
    if (!pos) return;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', pos.clone());
    const normal = src.getAttribute('normal');
    if (normal) g.setAttribute('normal', normal.clone());
    const uv = src.getAttribute('uv');
    g.setAttribute('uv', uv ? uv.clone() : new THREE.BufferAttribute(new Float32Array(pos.count * 2), 2));
    if (src.index) g.setIndex(src.index.clone());
    else g.setIndex([...Array(pos.count).keys()]);
    if (!normal) g.computeVertexNormals();
    g.applyMatrix4(new THREE.Matrix4().multiplyMatrices(toLocal, mesh.matrixWorld));
    parts.push(g);
  });
  if (skinned || parts.length === 0) {
    parts.forEach((g) => g.dispose());
    return null;
  }
  const merged = parts.length === 1 ? parts[0] : mergeGeometries(parts, false);
  if (!merged) {
    parts.forEach((g) => g.dispose());
    return null;
  }
  const welded = mergeVertices(merged, weldTolerance);
  const out: FractureSourceArrays = {
    positions: new Float32Array(welded.getAttribute('position').array as ArrayLike<number>),
    normals: new Float32Array(welded.getAttribute('normal').array as ArrayLike<number>),
    uvs: new Float32Array(welded.getAttribute('uv').array as ArrayLike<number>),
    index: new Uint32Array(welded.getIndex()!.array as ArrayLike<number>),
  };
  parts.forEach((g) => g.dispose());
  merged.dispose();
  welded.dispose();
  return out;
}

/** Fracture worker runner (browser). Returns null when workers are unavailable. */
export function createFractureWorkerRunner(): (FractureRunner & { terminate: () => void }) | null {
  if (typeof Worker === 'undefined') return null;
  let worker: Worker;
  try {
    worker = new Worker(new URL('./fractureWorker.ts', import.meta.url), { type: 'module' });
  } catch {
    return null;
  }
  const pending = new Map<number, (r: FractureResult) => void>();
  worker.onmessage = (e: MessageEvent<FractureResult>) => {
    const done = pending.get(e.data.id);
    pending.delete(e.data.id);
    done?.(e.data);
  };
  worker.onerror = (e) => {
    e.preventDefault();
    for (const [id, done] of pending) done({ id, ok: false, ms: 0, chunks: [], error: e.message || 'worker error' });
    pending.clear();
  };
  const run = ((req: FractureRequest) =>
    new Promise<FractureResult>((resolve) => {
      pending.set(req.id, resolve);
      // Copy (not transfer) the cached source so it stays reusable on the main thread
      worker.postMessage(req);
    })) as FractureRunner & { terminate: () => void };
  run.terminate = () => {
    worker.terminate();
    pending.clear();
  };
  return run;
}

export function createInnerMarbleMaterial(color: 'w' | 'b'): THREE.MeshStandardMaterial {
  // Freshly broken marble: lighter and matte, no albedo map (so no texture seams on the cut faces)
  return new THREE.MeshStandardMaterial({
    name: `marble_interior_${color}`,
    color: color === 'w' ? 0xf4f0e8 : 0x6a676b,
    roughness: 0.9,
    metalness: 0,
  });
}

interface PendingFracture {
  seed: number;
  state: 'pending' | 'ready' | 'failed';
  result: FractureResult | null;
}

interface LiveChunk {
  mesh: THREE.Mesh;
  state: ChunkState;
  baseScale: number;
  spawnOrder: number;
}

export interface TriggerInput {
  outerMaterial: THREE.Material;
  color: 'w' | 'b';
  /** World matrix of the fracture source's space at impact (the piece's motion pivot). */
  frame: THREE.Matrix4;
  impactWorld: Vec3;
  /** Horizontal hit direction (attacker -> captured). */
  direction: [number, number];
}

export interface FractureSystemOptions {
  scene: THREE.Object3D;
  groundY: number;
  runner: FractureRunner | null;
  maxActiveChunks?: number;
  tuning?: FractureTuning;
  random?: () => number;
}

export class MarbleFractureSystem {
  readonly stats = { fractures: 0, fallbacks: 0, peakActive: 0, lastFractureMs: 0, maxFractureMs: 0, lastSpawnMs: 0, maxSpawnMs: 0 };
  private readonly scene: THREE.Object3D;
  private readonly groundY: number;
  private readonly runner: FractureRunner | null;
  private readonly maxActive: number;
  private readonly tuning: FractureTuning;
  private readonly random: () => number;
  private readonly pending = new Map<number, PendingFracture>();
  private readonly chunks: LiveChunk[] = [];
  private readonly sim = new ChunkSimulator();
  private readonly innerMaterials: Record<'w' | 'b', THREE.MeshStandardMaterial>;
  private nextHandle = 1;
  private spawnCounter = 0;
  private disposed = false;

  constructor(opts: FractureSystemOptions) {
    this.scene = opts.scene;
    this.groundY = opts.groundY;
    this.runner = opts.runner;
    this.maxActive = Math.max(1, opts.maxActiveChunks ?? MAX_ACTIVE_CHUNKS);
    this.tuning = opts.tuning ?? DEFAULT_FRACTURE_TUNING;
    this.random = opts.random ?? Math.random;
    this.innerMaterials = { w: createInnerMarbleMaterial('w'), b: createInnerMarbleMaterial('b') };
  }

  get enabled(): boolean {
    return Boolean(this.runner) && !this.disposed;
  }

  get activeCount(): number {
    return this.chunks.length;
  }

  get pendingCount(): number {
    return this.pending.size;
  }

  /** Starts fracturing a source in the background. Returns a handle (0 if disabled). */
  prepare(source: FractureSourceArrays, impactLocal: Vec3 | null, impactRadius: number, seed?: number): number {
    if (!this.enabled || !this.runner) return 0;
    const handle = this.nextHandle++;
    const s = seed ?? Math.floor(this.random() * 2147483646) + 1;
    const entry: PendingFracture = { seed: s, state: 'pending', result: null };
    this.pending.set(handle, entry);
    const req: FractureRequest = {
      id: handle,
      seed: s,
      fragmentCount: fragmentCountForSeed(s),
      impactPoint: impactLocal,
      impactRadius,
      ...source,
    };
    this.runner(req).then(
      (result) => {
        if (this.pending.get(handle) !== entry) return; // cancelled or cleared meanwhile
        entry.result = result;
        entry.state = result.ok ? 'ready' : 'failed';
        if (!result.ok) console.warn('Marble fracture failed, using shard effect:', result.error);
      },
      (err) => {
        if (this.pending.get(handle) !== entry) return;
        entry.state = 'failed';
        console.warn('Marble fracture failed, using shard effect:', err);
      }
    );
    return handle;
  }

  isReady(handle: number): boolean {
    return this.pending.get(handle)?.state === 'ready';
  }

  cancel(handle: number): void {
    this.pending.delete(handle);
  }

  /**
   * Spawns the chunks for a prepared fracture. Returns false (and the caller should use the simple
   * shard effect) when the fracture is not ready, failed, or was cancelled.
   */
  trigger(handle: number, input: TriggerInput): boolean {
    const entry = this.pending.get(handle);
    this.pending.delete(handle);
    if (!entry || entry.state !== 'ready' || !entry.result || this.disposed) {
      this.stats.fallbacks++;
      return false;
    }
    const result = entry.result;
    const spawnStart = typeof performance !== 'undefined' ? performance.now() : 0;
    this.stats.fractures++;
    this.stats.lastFractureMs = result.ms;
    this.stats.maxFractureMs = Math.max(this.stats.maxFractureMs, result.ms);

    // Never let the live chunk count grow: retire the oldest chunks first
    const overflow = this.chunks.length + result.chunks.length - this.maxActive;
    if (overflow > 0) this.removeOldest(overflow);

    const framePos = new THREE.Vector3();
    const frameQuat = new THREE.Quaternion();
    const frameScale = new THREE.Vector3();
    input.frame.decompose(framePos, frameQuat, frameScale);
    const s = frameScale.x;
    const rng = createSeededRng(entry.seed ^ 0x9e3779b9);
    const materials = [input.outerMaterial, this.innerMaterials[input.color === 'b' ? 'b' : 'w']];
    const center = new THREE.Vector3();
    const size = new THREE.Vector3();
    const chunks = result.chunks.slice(0, this.maxActive);
    for (const c of chunks) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(c.positions, 3));
      geo.setAttribute('normal', new THREE.BufferAttribute(c.normals, 3));
      geo.setAttribute('uv', new THREE.BufferAttribute(c.uvs, 2));
      geo.setIndex(new THREE.BufferAttribute(c.index, 1));
      geo.addGroup(0, c.outerIndexCount, 0);
      geo.addGroup(c.outerIndexCount, c.index.length - c.outerIndexCount, 1);
      geo.computeBoundingBox();
      geo.computeBoundingSphere();
      geo.boundingBox!.getSize(size);
      const mesh = new THREE.Mesh(geo, materials);
      mesh.name = 'marbleFractureChunk';
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      center.set(c.center[0], c.center[1], c.center[2]).applyMatrix4(input.frame);
      mesh.position.copy(center);
      mesh.quaternion.copy(frameQuat);
      mesh.scale.setScalar(s);
      const p: Vec3 = [center.x, center.y, center.z];
      const launch = launchChunk({ center: p, impact: input.impactWorld, direction: input.direction, size: size.length() * s }, rng, this.tuning);
      const state = createChunkState(
        p,
        [size.x * 0.5 * s, size.y * 0.5 * s, size.z * 0.5 * s],
        [frameQuat.x, frameQuat.y, frameQuat.z, frameQuat.w],
        launch
      );
      this.scene.add(mesh);
      this.chunks.push({ mesh, state, baseScale: s, spawnOrder: this.spawnCounter++ });
    }
    this.stats.peakActive = Math.max(this.stats.peakActive, this.chunks.length);
    if (typeof performance !== 'undefined') {
      this.stats.lastSpawnMs = performance.now() - spawnStart;
      this.stats.maxSpawnMs = Math.max(this.stats.maxSpawnMs, this.stats.lastSpawnMs);
    }
    return true;
  }

  step(frameDt: number, obstacles: readonly CylinderObstacle[] = []): void {
    if (this.chunks.length === 0) {
      this.sim.reset();
      return;
    }
    this.sim.advance(
      this.chunks.map((c) => c.state),
      frameDt,
      this.groundY,
      obstacles,
      this.tuning
    );
    for (let i = this.chunks.length - 1; i >= 0; i--) {
      const c = this.chunks[i];
      if (c.state.done) {
        this.disposeChunk(c);
        this.chunks.splice(i, 1);
        continue;
      }
      c.mesh.position.set(c.state.p[0], c.state.p[1], c.state.p[2]);
      c.mesh.quaternion.set(c.state.q[0], c.state.q[1], c.state.q[2], c.state.q[3]);
      c.mesh.scale.setScalar(Math.max(1e-4, c.baseScale * c.state.scale));
    }
  }

  /** Live chunk positions/scales (test + evidence hook). */
  debugChunks(): { p: Vec3; scale: number; settled: boolean }[] {
    return this.chunks.map((c) => ({ p: [...c.state.p] as Vec3, scale: c.state.scale, settled: c.state.settled }));
  }

  /** Removes every live chunk and forgets pending fractures (undo/reset/new game). */
  clear(): void {
    for (const c of this.chunks) this.disposeChunk(c);
    this.chunks.length = 0;
    this.pending.clear();
    this.sim.reset();
  }

  dispose(): void {
    this.clear();
    this.innerMaterials.w.dispose();
    this.innerMaterials.b.dispose();
    this.disposed = true;
  }

  private removeOldest(n: number): void {
    this.chunks.sort((a, b) => a.spawnOrder - b.spawnOrder);
    const removed = this.chunks.splice(0, Math.min(n, this.chunks.length));
    for (const c of removed) this.disposeChunk(c);
  }

  private disposeChunk(c: LiveChunk): void {
    c.mesh.removeFromParent();
    c.mesh.geometry.dispose();
  }
}
