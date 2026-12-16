import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import {
  MAX_CHUNKS_PER_CAPTURE,
  MAX_REQUESTED_FRAGMENTS,
  MIN_REQUESTED_FRAGMENTS,
  capChunks,
  fractureArrays,
  fragmentCountForSeed,
  type FractureRequest,
  type FractureSourceArrays,
} from './fractureCore.ts';
import {
  ChunkSimulator,
  DEFAULT_FRACTURE_TUNING,
  createChunkState,
  createSeededRng,
  launchChunk,
  sizeSpeedFactor,
  supportBottomOffset,
  supportHalfHeight,
  type ChunkState,
  type Vec3,
} from './fracturePhysics.ts';
import { MAX_ACTIVE_CHUNKS, MarbleFractureSystem, buildFractureSource } from './fractureSystem.ts';
import { MARBLE_INTERIOR_LOOKS, createInnerMarbleMaterial, marblePositions } from './marbleInterior.ts';

const TYPES = ['pawn', 'rook', 'knight', 'bishop', 'queen', 'king'] as const;

async function loadMarbleSources(): Promise<Record<string, FractureSourceArrays>> {
  const buf = fs.readFileSync(new URL('../../public/assets/glb/marble_pieces.glb', import.meta.url));
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  const gltf = await new Promise<{ scene: THREE.Group }>((res, rej) => new GLTFLoader().parse(ab, '', res as never, rej));
  const out: Record<string, FractureSourceArrays> = {};
  for (const t of TYPES) {
    const node = gltf.scene.getObjectByName(t);
    assert.ok(node, `marble_pieces.glb has ${t}`);
    const holder = new THREE.Group();
    holder.add(node.clone());
    const src = buildFractureSource(holder);
    assert.ok(src, `fracture source for ${t}`);
    out[t] = src;
  }
  return out;
}

const sourcesPromise = loadMarbleSources();

function request(src: FractureSourceArrays, seed: number, id = 1): FractureRequest {
  return { id, seed, fragmentCount: fragmentCountForSeed(seed), impactPoint: [0, 0.45, 0.25], impactRadius: 0.25, ...src };
}

/** Edges shared by exactly two triangles (after welding positions) => closed surface. */
function openEdgeCount(positions: Float32Array, index: Uint32Array): number {
  const key = (i: number) => `${positions[i * 3].toFixed(5)},${positions[i * 3 + 1].toFixed(5)},${positions[i * 3 + 2].toFixed(5)}`;
  const ids = new Map<string, number>();
  const id = (i: number) => {
    const k = key(i);
    let v = ids.get(k);
    if (v === undefined) {
      v = ids.size;
      ids.set(k, v);
    }
    return v;
  };
  const edges = new Map<string, number>();
  for (let t = 0; t < index.length; t += 3) {
    const a = id(index[t]);
    const b = id(index[t + 1]);
    const c = id(index[t + 2]);
    for (const [u, v] of [[a, b], [b, c], [c, a]]) {
      if (u === v) continue;
      const k = u < v ? `${u}-${v}` : `${v}-${u}`;
      edges.set(k, (edges.get(k) ?? 0) + 1);
    }
  }
  let open = 0;
  for (const n of edges.values()) if (n === 1) open++;
  return open;
}

test('requested fragment count is seeded and within 8..13; per-capture cap keeps the largest chunks', () => {
  for (let s = 0; s < 200; s++) {
    const n = fragmentCountForSeed(s * 7919 + 13);
    assert.ok(n >= MIN_REQUESTED_FRAGMENTS && n <= MAX_REQUESTED_FRAGMENTS);
  }
  const many = Array.from({ length: 30 }, (_, i) => ({ index: new Uint32Array(3 * (i + 1)) }));
  const capped = capChunks(many);
  assert.equal(capped.length, MAX_CHUNKS_PER_CAPTURE);
  assert.equal(Math.min(...capped.map((c) => c.index.length)), 3 * 11);
});

test('marble pieces fracture into 8..20 capped chunks, deterministic per seed and different across seeds', async () => {
  const sources = await sourcesPromise;
  for (const t of TYPES) {
    const a = fractureArrays(request(sources[t], 1234));
    const b = fractureArrays(request(sources[t], 1234));
    const c = fractureArrays(request(sources[t], 98765));
    assert.ok(a.ok, `${t}: ${a.error}`);
    assert.ok(a.chunks.length >= 8 && a.chunks.length <= MAX_CHUNKS_PER_CAPTURE, `${t}: ${a.chunks.length} chunks`);
    assert.equal(a.chunks.length, b.chunks.length);
    assert.deepEqual(a.chunks.map((k) => k.center), b.chunks.map((k) => k.center));
    assert.notDeepEqual(a.chunks.map((k) => k.center), c.chunks.map((k) => k.center));
    for (const k of a.chunks) {
      assert.ok(k.index.length > k.outerIndexCount, `${t}: chunk has capped cut faces`);
      assert.equal(k.index.length % 3, 0);
      for (const v of k.positions) assert.ok(Number.isFinite(v));
    }
    // Uneven sizes: largest chunk clearly bigger than the smallest
    const sizes = a.chunks.map((k) => k.index.length).sort((x, y) => x - y);
    assert.ok(sizes[sizes.length - 1] > sizes[0] * 1.5, `${t}: uneven chunk sizes`);
  }
});

test('cut faces close the chunks: no more open edges than the source mesh had', async () => {
  const sources = await sourcesPromise;
  for (const t of TYPES) {
    const src = sources[t];
    const srcOpen = openEdgeCount(src.positions, src.index);
    const r = fractureArrays(request(src, 4242));
    assert.ok(r.ok);
    let open = 0;
    for (const k of r.chunks) open += openEdgeCount(k.positions, k.index);
    assert.ok(open <= srcOpen + 4, `${t}: chunks open edges ${open} vs source ${srcOpen}`);
  }
});

function launchAll(seed: number, centers: Vec3[], impact: Vec3, dir: [number, number]): ChunkState[] {
  const rng = createSeededRng(seed);
  return centers.map((c) => {
    // Mixed chunk sizes like a real fracture: a few large base pieces, many small ones (bbox diagonal 0.04-0.2 m)
    const size = 0.04 + 0.16 * rng() * rng();
    const h = size / (2 * Math.sqrt(3));
    return createChunkState(c, [h, h, h], [0, 0, 0, 1], launchChunk({ center: c, impact, direction: dir, size }, rng));
  });
}

function sampleCenters(seed: number, n = 14): Vec3[] {
  const rng = createSeededRng(seed);
  return Array.from({ length: n }, () => [(rng() - 0.5) * 0.18, 0.8 + rng() * 0.4, (rng() - 0.5) * 0.18] as Vec3);
}

function simulate(chunks: ChunkState[], seconds: number, fps = 60): void {
  const sim = new ChunkSimulator();
  // Synthetic chunks start near the origin; an unbounded board keeps these tests about launch + contact only
  const tuning = { ...DEFAULT_FRACTURE_TUNING, groundHalfExtent: 100 };
  for (let i = 0; i < Math.round(seconds * fps); i++) sim.advance(chunks, 1 / fps, 0.775, [], tuning);
}

test('chunk physics is deterministic for a seed and frame-rate independent', () => {
  const centers = sampleCenters(7);
  const a = launchAll(99, centers, [0, 1, 0.12], [0, -1]);
  const b = launchAll(99, centers, [0, 1, 0.12], [0, -1]);
  const c = launchAll(99, centers, [0, 1, 0.12], [0, -1]);
  simulate(a, 0.6, 60);
  simulate(b, 0.6, 60);
  simulate(c, 0.6, 144);
  assert.deepEqual(a.map((s) => s.p), b.map((s) => s.p));
  for (let i = 0; i < a.length; i++) {
    for (let k = 0; k < 3; k++) assert.ok(Math.abs(a[i].p[k] - c[i].p[k]) < 0.01, 'fps independent');
  }
});

test('launch: backward spray within a ~40 deg fan, faster near the impact and for small chunks', () => {
  const dir: [number, number] = [0.6, -0.8];
  const impact: Vec3 = [-0.6 * 0.09, 0.95, 0.8 * 0.09];
  const along: number[] = [];
  const lateral: number[] = [];
  for (let s = 1; s <= 20; s++) {
    const centers = sampleCenters(s);
    const chunks = launchAll(s * 31, centers, impact, dir);
    for (const ch of chunks) {
      const sp = Math.hypot(ch.v[0], ch.v[2]);
      assert.ok(sp > 0.6 && sp < 3.2, 'launch speed ' + sp.toFixed(2) + ' (spray, not an explosion)');
      assert.ok(ch.v[1] > 0.3 && ch.v[1] < 1.3, 'some lift');
      const fan = Math.abs(Math.atan2(-ch.v[0] * dir[1] + ch.v[2] * dir[0], ch.v[0] * dir[0] + ch.v[2] * dir[1]));
      assert.ok(fan <= (40 * Math.PI) / 180 + 1e-9, 'fan ' + (fan * 57.3).toFixed(1) + ' deg');
    }
    const starts = chunks.map((c) => [...c.p] as Vec3);
    simulate(chunks, 2.0);
    chunks.forEach((c, i) => {
      const dx = c.p[0] - starts[i][0];
      const dz = c.p[2] - starts[i][2];
      along.push(dx * dir[0] + dz * dir[1]);
      lateral.push(Math.abs(-dx * dir[1] + dz * dir[0]));
    });
  }
  assert.ok(lateral.some((l) => l > 0.1), 'chunks fan out sideways');
  assert.ok(along.every((a) => a > 0), 'every chunk moves away from the attacker');
  assert.ok(Math.max(...along) < 2.0, 'max travel ' + Math.max(...along).toFixed(2) + ' m (spray, not an explosion)');

  // Velocity falls off with distance from the impact point, and small chunks fly faster
  const near = launchChunk({ center: [impact[0] + 0.01, impact[1], impact[2]], impact, direction: dir }, () => 0.5);
  const far = launchChunk({ center: [impact[0] + 0.3, impact[1] + 0.2, impact[2]], impact, direction: dir }, () => 0.5);
  assert.ok(Math.hypot(near.v[0], near.v[2]) > Math.hypot(far.v[0], far.v[2]) * 1.3);
  const small = launchChunk({ center: [0, 1, 0], impact, direction: dir, size: 0.04 }, () => 0.5);
  const big = launchChunk({ center: [0, 1, 0], impact, direction: dir, size: 0.2 }, () => 0.5);
  assert.ok(Math.hypot(small.v[0], small.v[2]) > Math.hypot(big.v[0], big.v[2]) * 1.4);
  assert.equal(sizeSpeedFactor(undefined), 1);
});

test('chunks thrown past the board edge drop and shrink out instead of hovering', () => {
  const c = createChunkState([1.45, 0.9, 0], [0.02, 0.02, 0.02], [0, 0, 0, 1], { v: [1.5, 0.5, 0], w: [0, 0, 0] });
  const sim = new ChunkSimulator();
  for (let i = 0; i < 60 * 3 && !c.done; i++) sim.advance([c], 1 / 60, 0.775);
  assert.ok(c.done, 'finished');
  assert.ok(c.p[1] < 0.775, 'fell below the board level');
});

test('chunks bounce, settle on the board, then shrink out and finish', () => {
  const chunks = launchAll(5, sampleCenters(5), [0, 1, 0.1], [0, -1]);
  const sim = new ChunkSimulator();
  let minBottom = Infinity;
  let settledSeen = false;
  const tEnd = DEFAULT_FRACTURE_TUNING.maxLife + DEFAULT_FRACTURE_TUNING.shrinkDuration + 0.1;
  for (let i = 0; i < Math.round(tEnd * 60); i++) {
    sim.advance(chunks, 1 / 60, 0.775, [], { ...DEFAULT_FRACTURE_TUNING, groundHalfExtent: 100 });
    for (const c of chunks) {
      if (c.done) continue;
      minBottom = Math.min(minBottom, c.p[1] - supportHalfHeight(c.q, c.half, c.scale));
      if (c.settled) settledSeen = true;
    }
  }
  assert.ok(minBottom > 0.775 - 1e-3, 'never sinks through the board');
  assert.ok(settledSeen, 'chunks come to rest');
  assert.ok(chunks.every((c) => c.done && c.scale === 0), 'all chunks shrink out and finish');
});

test('real fractured pieces: chunks come to rest 0.5-1 m back along the hit, fanned within ~40 deg (sides 0.1-0.35 m)', async () => {
  const sources = await sourcesPromise;
  const GY = 0.775;
  const S = 0.34;
  const along: number[] = [];
  const lateral: number[] = [];
  const angle: number[] = [];
  for (const t of ['pawn', 'rook', 'knight', 'bishop', 'queen'] as const) {
    for (let k = 0; k < 4; k++) {
      const scene = new THREE.Scene();
      let seed = 7 + k * 13 + t.length;
      const system = new MarbleFractureSystem({
        scene,
        groundY: GY,
        runner: (req) => Promise.resolve(fractureArrays(req)),
        random: () => ((seed = (seed * 16807) % 2147483647) / 2147483647),
      });
      const sq = new THREE.Vector3(0.17, GY, -0.17);
      const ang = k * 1.6;
      const dir: [number, number] = [Math.sin(ang), Math.cos(ang)];
      const frame = new THREE.Matrix4().compose(sq, new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(-dir[0], -dir[1])), new THREE.Vector3(S, S, S));
      const impact: Vec3 = [sq.x - dir[0] * 0.087, GY + 0.2, sq.z - dir[1] * 0.087];
      const local = new THREE.Vector3(...impact).applyMatrix4(frame.clone().invert());
      const h = system.prepare(sources[t], [local.x, local.y, local.z], 0.3);
      await new Promise((r) => setTimeout(r, 0));
      assert.ok(system.trigger(h, { outerMaterial: new THREE.MeshBasicMaterial(), color: 'w', frame, impactWorld: impact, direction: dir }));
      const rest = new Map<number, Vec3>();
      for (let i = 0; i < 60 * 4 && system.activeCount; i++) {
        system.step(1 / 60);
        system.debugChunks().forEach((c, idx) => {
          if (c.settled && !rest.has(idx)) rest.set(idx, c.p);
        });
      }
      for (const p of rest.values()) {
        const ox = p[0] - sq.x;
        const oz = p[2] - sq.z;
        const a = ox * dir[0] + oz * dir[1];
        const l = -ox * dir[1] + oz * dir[0];
        along.push(a);
        lateral.push(Math.abs(l));
        angle.push(Math.abs(Math.atan2(l, a)));
      }
      system.dispose();
    }
  }
  const q = (a: number[], f: number) => [...a].sort((x, y) => x - y)[Math.floor((a.length - 1) * f)];
  assert.ok(along.length > 100);
  assert.ok(along.every((a) => a > 0), 'every chunk lands behind the piece, away from the attacker');
  assert.ok(q(along, 0.5) >= 0.5 && q(along, 0.5) <= 1.0, 'median travel ' + q(along, 0.5).toFixed(2));
  assert.ok(q(along, 0.95) < 1.6, 'p95 travel ' + q(along, 0.95).toFixed(2));
  assert.ok(q(lateral, 0.5) >= 0.1 && q(lateral, 0.5) <= 0.35, 'median side spread ' + q(lateral, 0.5).toFixed(2));
  assert.ok(q(angle, 0.9) <= (42 * Math.PI) / 180, 'p90 fan angle ' + ((q(angle, 0.9) * 180) / Math.PI).toFixed(1));
});

test('fracture system caps live chunks, disposes geometry and falls back when not ready', async () => {
  const sources = await sourcesPromise;
  let created = 0;
  let disposed = 0;
  const scene = new THREE.Scene();
  const origAdd = scene.add.bind(scene);
  scene.add = ((...objs: THREE.Object3D[]) => {
    for (const o of objs) {
      created++;
      (o as THREE.Mesh).geometry.addEventListener('dispose', () => {
        disposed++;
      });
    }
    return origAdd(...objs);
  }) as typeof scene.add;
  let seed = 10;
  const system = new MarbleFractureSystem({
    scene,
    groundY: 0.775,
    runner: (req) => Promise.resolve(fractureArrays(req)),
    random: () => ((seed = (seed * 16807) % 2147483647) / 2147483647),
  });
  const outer = new THREE.MeshStandardMaterial();
  const frame = new THREE.Matrix4().compose(new THREE.Vector3(0.3, 0.775, -0.2), new THREE.Quaternion(), new THREE.Vector3(0.36, 0.36, 0.36));
  const input = { outerMaterial: outer, color: 'w' as const, frame, impactWorld: [0.3, 0.95, -0.15] as Vec3, direction: [0, -1] as [number, number] };

  // Not ready yet -> caller must use the simple shard effect
  const early = system.prepare(sources.pawn, [0, 0.45, 0.2], 0.2);
  assert.equal(system.trigger(early, input), false);

  for (let i = 0; i < 12; i++) {
    const h = system.prepare(sources[TYPES[i % TYPES.length]], [0, 0.45, 0.2], 0.2);
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(system.isReady(h), true);
    assert.equal(system.trigger(h, input), true);
    assert.ok(system.activeCount <= MAX_ACTIVE_CHUNKS, `active ${system.activeCount}`);
    assert.equal(scene.children.length, system.activeCount, 'scene holds only live chunks');
    system.step(1 / 60);
  }
  assert.equal(created - disposed, system.activeCount, 'every retired chunk was disposed');
  assert.ok(system.stats.peakActive <= MAX_ACTIVE_CHUNKS);

  // Let everything settle and shrink out
  for (let i = 0; i < 60 * 4; i++) system.step(1 / 60);
  assert.equal(system.activeCount, 0);
  assert.equal(scene.children.length, 0);
  assert.equal(created, disposed);

  // clear() drops pending fractures and live chunks
  const h = system.prepare(sources.king, null, 0.2);
  await new Promise((r) => setTimeout(r, 0));
  system.trigger(h, input);
  assert.ok(system.activeCount > 0);
  system.clear();
  assert.equal(system.activeCount, 0);
  assert.equal(created, disposed);
  system.dispose();
  assert.equal(system.enabled, false);
});

test('interior marble: solid texture in unfractured-piece space, distinct white/charcoal looks, separate programs', async () => {
  const sources = await sourcesPromise;
  const r = fractureArrays(request(sources.rook, 2024));
  assert.ok(r.ok);
  // marblePos reconstructs the original piece-space position, so veins line up across chunks
  for (const k of r.chunks.slice(0, 3)) {
    const mp = marblePositions(k.positions, k.center);
    for (let i = 0; i < 9; i++) assert.ok(Math.abs(mp[i] - (k.positions[i] + k.center[i % 3])) < 1e-6);
  }
  const w = createInnerMarbleMaterial('w');
  const b = createInnerMarbleMaterial('b');
  assert.notEqual(w.customProgramCacheKey(), b.customProgramCacheKey());
  assert.ok(w.roughness > 0.5 && w.roughness < 0.8 && b.roughness > 0.5 && b.roughness < 0.8, 'slightly matte');
  assert.ok(new THREE.Color(MARBLE_INTERIOR_LOOKS.w.base).getHSL({ h: 0, s: 0, l: 0 }, THREE.SRGBColorSpace).l > 0.85, 'white marble is white');
  const hsl = new THREE.Color(MARBLE_INTERIOR_LOOKS.b.base).getHSL({ h: 0, s: 0, l: 0 }, THREE.SRGBColorSpace);
  assert.ok(hsl.l < 0.25 && hsl.s < 0.1, 'black marble is a neutral dark charcoal (not mauve)');
  // The shader patch hooks the standard chunks it relies on
  const shader = { vertexShader: THREE.ShaderLib.standard.vertexShader, fragmentShader: THREE.ShaderLib.standard.fragmentShader, uniforms: {} } as unknown as THREE.WebGLProgramParametersWithUniforms;
  w.onBeforeCompile(shader, undefined as unknown as THREE.WebGLRenderer);
  assert.match(shader.vertexShader, /vMarblePos = marblePos;/);
  assert.match(shader.fragmentShader, /diffuseColor\.rgb = col;/);
  w.dispose();
  b.dispose();
});

test('supportBottomOffset uses actual vertices instead of OBB corners and persistent chunks stay settled until cleared', async () => {
  const wedgeVerts = new Float32Array([
    -0.1, -0.02, 0,
     0.1, -0.02, 0,
     0.0,  0.12, 0,
     0.0,  0.00, 0.08,
  ]);
  const q45 = [0, 0, Math.sin(Math.PI / 8), Math.cos(Math.PI / 8)] as [number, number, number, number];
  const obb = supportHalfHeight(q45, [0.1, 0.07, 0.04], 1);
  const exact = supportBottomOffset(q45, [0.1, 0.07, 0.04], wedgeVerts, 1);
  assert.ok(exact < obb, `exact vertex support (${exact.toFixed(4)}) avoids OBB floating (${obb.toFixed(4)})`);

  const sources = await sourcesPromise;
  const scene = new THREE.Scene();
  const system = new MarbleFractureSystem({
    scene,
    groundY: 0.775,
    runner: (req) => new Promise((res) => setTimeout(() => res(fractureArrays(req)), 5)),
  });
  const h = system.prepare(sources.king, [0, 0.9, 0], 0.45, 777);
  assert.equal(system.isPending(h), true);
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(system.isPending(h), false);
  assert.equal(system.isReady(h), true);

  const frame = new THREE.Matrix4().compose(new THREE.Vector3(0, 0.89, 0), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), 1.69), new THREE.Vector3(0.34, 0.34, 0.34));
  assert.equal(
    system.trigger(h, {
      outerMaterial: new THREE.MeshBasicMaterial(),
      color: 'b',
      frame,
      impactWorld: [0, 0.85, 0.25],
      direction: [0, 1],
      persistent: true,
      launchScale: 0.34,
    }),
    true
  );
  const count = system.activeCount;
  assert.ok(count > 0);

  for (let i = 0; i < 60 * 8; i++) system.step(1 / 60);
  assert.equal(system.activeCount, count, 'persistent chunks never shrink or despawn over time');
  assert.ok(system.debugChunks().every((c) => c.settled && c.scale === 1), 'persistent chunks settle at full scale');

  system.clearPersistent();
  assert.equal(system.activeCount, 0);
  system.dispose();
});

test('prebuildStep incrementally builds chunk geometries reused on trigger and disposed on cancel', async () => {
  const sources = await sourcesPromise;
  const scene = new THREE.Scene();
  const system = new MarbleFractureSystem({
    scene,
    groundY: 0.775,
    runner: (req) => Promise.resolve(fractureArrays(req)),
  });

  const h1 = system.prepare(sources.rook, [0, 0.4, 0.2], 0.25, 101);
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(system.isReady(h1), true);
  // Step 2 chunks at a time until complete
  let steps = 0;
  while (!system.prebuildStep(h1, 2) && steps < 20) steps++;
  assert.equal(system.prebuildStep(h1, 2), true);
  assert.ok(steps >= 1);

  const frame = new THREE.Matrix4().compose(new THREE.Vector3(0, 0.775, 0), new THREE.Quaternion(), new THREE.Vector3(0.34, 0.34, 0.34));
  assert.equal(
    system.trigger(h1, {
      outerMaterial: new THREE.MeshBasicMaterial(),
      color: 'w',
      frame,
      impactWorld: [0, 0.9, 0.1],
      direction: [0, -1],
    }),
    true
  );
  assert.ok(system.activeCount > 0);

  // Cancel after partial prebuild must dispose any built pending geometries cleanly
  const h2 = system.prepare(sources.pawn, [0, 0.4, 0.2], 0.25, 202);
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(system.prebuildStep(h2, 2), false);
  system.cancel(h2);
  assert.equal(system.isReady(h2), false);
  assert.equal(system.pendingCount, 0);

  system.dispose();
});


