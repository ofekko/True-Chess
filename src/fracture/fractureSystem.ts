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
import { MARBLE_POS_ATTRIBUTE, createInnerMarbleMaterial, marblePositions } from './marbleInterior.ts';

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

export { createInnerMarbleMaterial };

interface PrebuiltChunk {
  geo: THREE.BufferGeometry;
  size: Vec3;
  unitSupportVertices: Float32Array;
}

interface PendingFracture {
  seed: number;
  state: 'pending' | 'ready' | 'failed';
  result: FractureResult | null;
  prebuilt: PrebuiltChunk[];
}

interface LiveChunk {
  mesh: THREE.Mesh;
  state: ChunkState;
  baseScale: number;
  spawnOrder: number;
  persistent: boolean;
}

const SUPPORT_DIRS: ReadonlyArray<[number, number, number]> = (() => {
  const dirs: [number, number, number][] = [];
  for (let x = -1; x <= 1; x++) {
    for (let y = -1; y <= 1; y++) {
      for (let z = -1; z <= 1; z++) {
        if (x === 0 && y === 0 && z === 0) continue;
        const l = Math.hypot(x, y, z);
        dirs.push([x / l, y / l, z / l]);
      }
    }
  }
  return dirs;
})();

function extractSupportVertices(positions: Float32Array, scale: number): Float32Array {
  const vCount = positions.length / 3;
  if (vCount <= 26) {
    const out = new Float32Array(positions.length);
    for (let i = 0; i < positions.length; i++) out[i] = positions[i] * scale;
    return out;
  }
  const bestIndices = new Set<number>();
  for (const [dx, dy, dz] of SUPPORT_DIRS) {
    let bestDot = -Infinity;
    let bestIdx = 0;
    for (let i = 0; i < positions.length; i += 3) {
      const d = positions[i] * dx + positions[i + 1] * dy + positions[i + 2] * dz;
      if (d > bestDot) {
        bestDot = d;
        bestIdx = i;
      }
    }
    bestIndices.add(bestIdx);
  }
  const out = new Float32Array(bestIndices.size * 3);
  let k = 0;
  for (const idx of bestIndices) {
    out[k++] = positions[idx] * scale;
    out[k++] = positions[idx + 1] * scale;
    out[k++] = positions[idx + 2] * scale;
  }
  return out;
}

export interface TriggerInput {
  outerMaterial: THREE.Material;
  color: 'w' | 'b';
  /** World matrix of the fracture source's space at impact (the piece's motion pivot). */
  frame: THREE.Matrix4;
  impactWorld: Vec3;
  /** Horizontal hit direction (attacker -> captured). */
  direction: [number, number];
  /** If true, chunks settle permanently until clear()/clearPersistent() is called (used for checkmate King). */
  persistent?: boolean;
  /** Optional launch speed multiplier (e.g. gentler collapse for checkmate King). */
  launchScale?: number;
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
    const entry: PendingFracture = { seed: s, state: 'pending', result: null, prebuilt: [] };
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

  isPending(handle: number): boolean {
    return this.pending.get(handle)?.state === 'pending';
  }

  isReady(handle: number): boolean {
    return this.pending.get(handle)?.state === 'ready';
  }

  cancel(handle: number): void {
    const entry = this.pending.get(handle);
    if (entry) this.disposePendingEntry(entry);
    this.pending.delete(handle);
  }

  /**
   * Incrementally prebuilds chunk BufferGeometries & support vertices once the worker completes
   * so trigger() on the capture blow frame incurs near-zero CPU allocation/VBO construction cost.
   */
  prebuildStep(handle: number, maxChunks = 4): boolean {
    const entry = this.pending.get(handle);
    if (!entry || entry.state !== 'ready' || !entry.result || this.disposed) return false;
    const targetCount = Math.min(this.maxActive, entry.result.chunks.length);
    if (entry.prebuilt.length >= targetCount) return true;
    const limit = Math.min(targetCount, entry.prebuilt.length + Math.max(1, maxChunks));
    const size = new THREE.Vector3();
    while (entry.prebuilt.length < limit) {
      const c = entry.result.chunks[entry.prebuilt.length];
      entry.prebuilt.push(this.buildPrebuiltChunk(c, size));
    }
    return entry.prebuilt.length >= targetCount;
  }

  /** Pre-compiles interior marble shaders against the scene at startup to avoid first-capture stalls. */
  warmUp(renderer: THREE.WebGLRenderer, camera: THREE.Camera, outerMaterials: readonly THREE.Material[]): void {
    if (this.disposed || outerMaterials.length === 0) return;
    const geo = new THREE.BufferGeometry();
    const zero3 = new Float32Array(9);
    const up3 = new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0]);
    const uv2 = new Float32Array(6);
    geo.setAttribute('position', new THREE.BufferAttribute(zero3, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(up3, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uv2, 2));
    geo.setAttribute(MARBLE_POS_ATTRIBUTE, new THREE.BufferAttribute(zero3, 3));
    geo.setIndex([0, 1, 2]);
    geo.addGroup(0, 3, 0);
    geo.addGroup(0, 3, 1);
    const outer = outerMaterials[0];
    for (const color of ['w', 'b'] as const) {
      const mesh = new THREE.Mesh(geo, [outer, this.innerMaterials[color]]);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      try {
        renderer.compile(mesh, camera, this.scene as THREE.Scene);
      } catch {
        // Ignore in headless/non-WebGL environments
      }
    }
    geo.dispose();
  }

  /**
   * Spawns the chunks for a prepared fracture. Returns false (and the caller should use the simple
   * shard effect) when the fracture is not ready, failed, or was cancelled.
   */
  trigger(handle: number, input: TriggerInput): boolean {
    const entry = this.pending.get(handle);
    this.pending.delete(handle);
    if (!entry || entry.state !== 'ready' || !entry.result || this.disposed) {
      if (entry) this.disposePendingEntry(entry);
      this.stats.fallbacks++;
      return false;
    }
    const result = entry.result;
    const spawnStart = typeof performance !== 'undefined' ? performance.now() : 0;
    this.stats.fractures++;
    this.stats.lastFractureMs = result.ms;
    this.stats.maxFractureMs = Math.max(this.stats.maxFractureMs, result.ms);

    const persistent = Boolean(input.persistent);
    // Keep persistent chunks untouched and evict only oldest temporary capture chunks when capping total count
    const persistentCount = this.chunks.reduce((acc, c) => acc + (c.persistent ? 1 : 0), 0);
    const effectiveCap = Math.max(this.maxActive, persistentCount + (persistent ? result.chunks.length : 0));
    const overflow = this.chunks.length + result.chunks.length - effectiveCap;
    if (overflow > 0) this.removeOldest(overflow);

    const framePos = new THREE.Vector3();
    const frameQuat = new THREE.Quaternion();
    const frameScale = new THREE.Vector3();
    input.frame.decompose(framePos, frameQuat, frameScale);
    const s = frameScale.x;
    const rng = createSeededRng(entry.seed ^ 0x9e3779b9);
    const materials = [input.outerMaterial, this.innerMaterials[input.color === 'b' ? 'b' : 'w']];
    const center = new THREE.Vector3();
    const sizeTmp = new THREE.Vector3();
    const chunks = result.chunks.slice(0, this.maxActive);
    for (let idx = 0; idx < chunks.length; idx++) {
      const c = chunks[idx];
      const pre = entry.prebuilt[idx] ?? this.buildPrebuiltChunk(c, sizeTmp);
      const mesh = new THREE.Mesh(pre.geo, materials);
      mesh.name = 'marbleFractureChunk';
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      center.set(c.center[0], c.center[1], c.center[2]).applyMatrix4(input.frame);
      mesh.position.copy(center);
      mesh.quaternion.copy(frameQuat);
      mesh.scale.setScalar(s);
      const p: Vec3 = [center.x, center.y, center.z];
      const diagLen = Math.hypot(pre.size[0], pre.size[1], pre.size[2]);
      const launch = launchChunk(
        {
          center: p,
          impact: input.impactWorld,
          direction: input.direction,
          size: diagLen * s,
          launchScale: input.launchScale,
        },
        rng,
        this.tuning
      );
      const supportVertices = new Float32Array(pre.unitSupportVertices.length);
      for (let vi = 0; vi < pre.unitSupportVertices.length; vi++) {
        supportVertices[vi] = pre.unitSupportVertices[vi] * s;
      }
      const state = createChunkState(
        p,
        [pre.size[0] * 0.5 * s, pre.size[1] * 0.5 * s, pre.size[2] * 0.5 * s],
        [frameQuat.x, frameQuat.y, frameQuat.z, frameQuat.w],
        launch,
        { supportVertices, persistent }
      );
      this.scene.add(mesh);
      this.chunks.push({ mesh, state, baseScale: s, spawnOrder: this.spawnCounter++, persistent });
    }
    for (let i = chunks.length; i < entry.prebuilt.length; i++) {
      entry.prebuilt[i].geo.dispose();
    }
    entry.prebuilt.length = 0;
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

  /** Removes persistent chunks (checkmate King replay/reset) while leaving unrelated chunks intact. */
  clearPersistent(): void {
    for (let i = this.chunks.length - 1; i >= 0; i--) {
      if (this.chunks[i].persistent) {
        this.disposeChunk(this.chunks[i]);
        this.chunks.splice(i, 1);
      }
    }
  }

  /** Removes every live chunk and forgets pending fractures (undo/reset/new game). */
  clear(): void {
    for (const c of this.chunks) this.disposeChunk(c);
    this.chunks.length = 0;
    for (const entry of this.pending.values()) this.disposePendingEntry(entry);
    this.pending.clear();
    this.sim.reset();
  }

  dispose(): void {
    this.clear();
    this.innerMaterials.w.dispose();
    this.innerMaterials.b.dispose();
    this.disposed = true;
  }

  private buildPrebuiltChunk(c: FractureResult['chunks'][number], sizeTmp: THREE.Vector3): PrebuiltChunk {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(c.positions, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(c.normals, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(c.uvs, 2));
    geo.setAttribute(MARBLE_POS_ATTRIBUTE, new THREE.BufferAttribute(marblePositions(c.positions, c.center), 3));
    geo.setIndex(new THREE.BufferAttribute(c.index, 1));
    geo.addGroup(0, c.outerIndexCount, 0);
    geo.addGroup(c.outerIndexCount, c.index.length - c.outerIndexCount, 1);
    geo.computeBoundingBox();
    geo.computeBoundingSphere();
    geo.boundingBox!.getSize(sizeTmp);
    return {
      geo,
      size: [sizeTmp.x, sizeTmp.y, sizeTmp.z],
      unitSupportVertices: extractSupportVertices(c.positions, 1),
    };
  }

  private disposePendingEntry(entry: PendingFracture): void {
    for (const pre of entry.prebuilt) pre.geo.dispose();
    entry.prebuilt.length = 0;
  }

  private removeOldest(n: number): void {
    this.chunks.sort((a, b) => a.spawnOrder - b.spawnOrder);
    let left = n;
    for (let i = 0; i < this.chunks.length && left > 0; ) {
      if (this.chunks[i].persistent) {
        i++;
        continue;
      }
      this.disposeChunk(this.chunks[i]);
      this.chunks.splice(i, 1);
      left--;
    }
  }

  private disposeChunk(c: LiveChunk): void {
    c.mesh.removeFromParent();
    c.mesh.geometry.dispose();
  }
}
