/**
 * Geometric Voronoi fracture of a piece mesh (pure, no DOM): runs inside the fracture worker and in
 * node tests. Uses @dgreenheck/three-pinata (MIT) for the 3D Voronoi cells and the capped cut faces;
 * material group 0 = original surface, group 1 = cut faces (interior marble).
 */
import * as THREE from 'three';
import { DestructibleMesh, FractureOptions } from '@dgreenheck/three-pinata';
import { createSeededRng } from './fracturePhysics.ts';

export const MIN_REQUESTED_FRAGMENTS = 8;
export const MAX_REQUESTED_FRAGMENTS = 13;
/** Hard per-capture cap; Voronoi cells can split into islands on non-convex parts. */
export const MAX_CHUNKS_PER_CAPTURE = 20;

export interface FractureSourceArrays {
  positions: Float32Array;
  normals: Float32Array;
  uvs: Float32Array;
  index: Uint32Array;
}

export interface FractureRequest extends FractureSourceArrays {
  id: number;
  seed: number;
  fragmentCount: number;
  /** Impact point in the source geometry's space (seeds cluster around it). */
  impactPoint?: [number, number, number] | null;
  impactRadius?: number;
}

export interface FractureChunkArrays {
  positions: Float32Array;
  normals: Float32Array;
  uvs: Float32Array;
  index: Uint32Array;
  /** Index count of the outer-surface group (group 0); the rest is the capped cut faces (group 1). */
  outerIndexCount: number;
  /** Chunk centre (bounding-box centre) in source space; arrays are relative to it. */
  center: [number, number, number];
}

export interface FractureResult {
  id: number;
  ok: boolean;
  ms: number;
  chunks: FractureChunkArrays[];
  error?: string;
}

/** Deterministic fragment count in [MIN, MAX] for a given seed. */
export function fragmentCountForSeed(seed: number): number {
  const span = MAX_REQUESTED_FRAGMENTS - MIN_REQUESTED_FRAGMENTS + 1;
  return MIN_REQUESTED_FRAGMENTS + (Math.abs(Math.floor(seed)) % span);
}

/** Keeps the largest chunks (by triangle count) when a fracture yields more than the cap. */
export function capChunks<T extends { index: ArrayLike<number> }>(chunks: T[], cap = MAX_CHUNKS_PER_CAPTURE): T[] {
  if (chunks.length <= cap) return chunks;
  return [...chunks].sort((a, b) => b.index.length - a.index.length).slice(0, cap);
}

/**
 * Voronoi seeds that lie inside the piece: each seed is a random surface vertex pulled part-way toward the
 * piece's vertical axis at that height (box-uniform seeds often land in the air around a slender piece and
 * leave empty cells). About half of the seeds cluster around the impact point when one is given.
 */
export function generateInteriorSeeds(
  positions: Float32Array,
  count: number,
  seed: number,
  impactPoint?: [number, number, number] | null,
  impactRadius = 0.25
): THREE.Vector3[] {
  const rng = createSeededRng(seed ^ 0x51ed27);
  const n = positions.length / 3;
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (let i = 0; i < n; i++) {
    const x = positions[i * 3];
    const z = positions[i * 3 + 2];
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  const axisX = (minX + maxX) * 0.5;
  const axisZ = (minZ + maxZ) * 0.5;
  const near: number[] = [];
  if (impactPoint) {
    const r2 = impactRadius * impactRadius;
    for (let i = 0; i < n; i++) {
      const dx = positions[i * 3] - impactPoint[0];
      const dy = positions[i * 3 + 1] - impactPoint[1];
      const dz = positions[i * 3 + 2] - impactPoint[2];
      if (dx * dx + dy * dy + dz * dz <= r2) near.push(i);
    }
  }
  const nearCount = near.length > 0 ? Math.round(count * 0.5) : 0;
  const seeds: THREE.Vector3[] = [];
  for (let k = 0; k < count; k++) {
    const i = k < nearCount ? near[Math.floor(rng() * near.length)] : Math.floor(rng() * n);
    const vx = positions[i * 3];
    const vy = positions[i * 3 + 1];
    const vz = positions[i * 3 + 2];
    const t = 0.15 + 0.7 * rng();
    seeds.push(new THREE.Vector3(axisX + (vx - axisX) * t, vy, axisZ + (vz - axisZ) * t));
  }
  return seeds;
}

export function fractureArrays(req: FractureRequest): FractureResult {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(req.positions, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(req.normals, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(req.uvs, 2));
  geometry.setIndex(new THREE.BufferAttribute(req.index, 1));
  const chunks: FractureChunkArrays[] = [];
  try {
    const mesh = new DestructibleMesh(geometry);
    const options = new FractureOptions({
      fractureMethod: 'voronoi',
      fragmentCount: Math.max(2, Math.round(req.fragmentCount)),
      voronoiOptions: {
        mode: '3D',
        seedPoints: generateInteriorSeeds(req.positions, Math.max(2, Math.round(req.fragmentCount)), req.seed, req.impactPoint, req.impactRadius),
      },
      seed: Math.abs(Math.floor(req.seed)) % 2147483647,
    });
    const fragments = mesh.fracture(options);
    for (const frag of fragments) {
      const g = frag.geometry;
      const pos = g.getAttribute('position');
      const idx = g.getIndex();
      if (!pos || !idx || idx.count < 3) {
        g.dispose();
        continue;
      }
      const outer = g.groups.find((gr) => gr.materialIndex === 0);
      chunks.push({
        positions: new Float32Array(pos.array as ArrayLike<number>),
        normals: new Float32Array((g.getAttribute('normal')?.array as ArrayLike<number>) ?? new Float32Array(pos.count * 3)),
        uvs: new Float32Array((g.getAttribute('uv')?.array as ArrayLike<number>) ?? new Float32Array(pos.count * 2)),
        index: new Uint32Array(idx.array as ArrayLike<number>),
        outerIndexCount: outer ? outer.count : idx.count,
        center: [frag.position.x, frag.position.y, frag.position.z],
      });
      g.dispose();
    }
    geometry.dispose();
    const capped = capChunks(chunks);
    if (capped.length < 2) throw new Error(`fracture produced ${capped.length} chunk(s)`);
    const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    return { id: req.id, ok: true, ms: t1 - t0, chunks: capped };
  } catch (err) {
    geometry.dispose();
    const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    return { id: req.id, ok: false, ms: t1 - t0, chunks: [], error: err instanceof Error ? err.message : String(err) };
  }
}

/** ArrayBuffers to transfer when posting a result from the worker. */
export function resultTransferables(result: FractureResult): ArrayBuffer[] {
  const out: ArrayBuffer[] = [];
  for (const c of result.chunks) {
    out.push(c.positions.buffer as ArrayBuffer, c.normals.buffer as ArrayBuffer, c.uvs.buffer as ArrayBuffer, c.index.buffer as ArrayBuffer);
  }
  return out;
}
