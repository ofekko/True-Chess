#!/usr/bin/env node
// Splits the merged marble chess-set GLB (one mesh holding all six piece types) into six
// normalised piece meshes and writes them to public/assets/glb/marble_pieces.glb.
//
// Usage: node tools/split-marble-pieces.mjs <path/to/pieces.glb> [out.glb]
//
// Method:
//  1. Weld vertices that share a position (UV seams duplicate them), then union-find over the
//     triangle index buffer to get connected components. The source has exactly six.
//  2. Identify each component from its silhouette metrics:
//       king  = tallest, queen = second tallest;
//       of the two shortest, the narrower footprint is the pawn, the wider (crenellated) the rook;
//       of the remaining two, the one whose upper half is most off-centre (asymmetric head) is the
//       knight, the other the bishop.
//  3. Normalise each piece: base at y = 0, base footprint centred on x = z = 0, uniform scale so
//     its height matches the current animated piece of the same type (template units, the game
//     scales by BOARD_SQ_SIZE), clamped so the footprint never exceeds MAX_FOOTPRINT, and rotate
//     the knight so its head faces +Z (the template forward the engine expects).
//  4. Write a GLB with one node + mesh per piece, named after the piece type, and no textures
//     (the runtime assigns the white/black marble materials).
import fs from 'node:fs';
import path from 'node:path';

// Heights of the current animated set (template units, measured from the shipped *_white GLBs).
const TARGET_HEIGHT = { pawn: 1.075, rook: 1.369, knight: 1.473, bishop: 1.582, queen: 1.615, king: 1.735 };
const MAX_FOOTPRINT = 0.84;
// Angle (radians, about +Y) that turns the knight's head from its measured direction to +Z.
// Derived from the head-offset vector below; verified with renders.
const KNIGHT_EXTRA_YAW = 0;

const [, , inPath, outArg] = process.argv;
if (!inPath) {
  console.error('usage: node tools/split-marble-pieces.mjs <pieces.glb> [out.glb]');
  process.exit(1);
}
const outPath = outArg || path.resolve(path.dirname(new URL(import.meta.url).pathname), '../public/assets/glb/marble_pieces.glb');

const buf = fs.readFileSync(inPath);
if (buf.readUInt32LE(0) !== 0x46546c67) throw new Error('not a GLB');
const jsonLen = buf.readUInt32LE(12);
const gltf = JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8'));
const binStart = 20 + jsonLen + 8;
const COMP = { 5126: Float32Array, 5123: Uint16Array, 5125: Uint32Array };
const NUM = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };
function readAccessor(i) {
  const a = gltf.accessors[i];
  const bv = gltf.bufferViews[a.bufferView];
  const C = COMP[a.componentType];
  const n = NUM[a.type];
  if (bv.byteStride && bv.byteStride !== n * C.BYTES_PER_ELEMENT) throw new Error('interleaved buffers not supported');
  const off = binStart + (bv.byteOffset || 0) + (a.byteOffset || 0);
  return { data: new C(buf.buffer.slice(buf.byteOffset + off, buf.byteOffset + off + a.count * n * C.BYTES_PER_ELEMENT)), n };
}
if (gltf.meshes.length !== 1 || gltf.meshes[0].primitives.length !== 1) throw new Error('expected one mesh with one primitive');
const prim = gltf.meshes[0].primitives[0];
const pos = readAccessor(prim.attributes.POSITION).data;
const nor = prim.attributes.NORMAL !== undefined ? readAccessor(prim.attributes.NORMAL).data : null;
const uv = prim.attributes.TEXCOORD_0 !== undefined ? readAccessor(prim.attributes.TEXCOORD_0).data : null;
const idx = readAccessor(prim.indices).data;
const vCount = pos.length / 3;

// The node chain in the source is a uniform 0.01 scale with Y up (two axis swaps cancel), so mesh
// space is already Y-up. Normalisation below makes the absolute scale irrelevant.

// 1. Connected components (with positional welding across UV seams).
const parent = new Int32Array(vCount);
for (let i = 0; i < vCount; i++) parent[i] = i;
const find = (x) => {
  while (parent[x] !== x) {
    parent[x] = parent[parent[x]];
    x = parent[x];
  }
  return x;
};
const union = (a, b) => {
  a = find(a);
  b = find(b);
  if (a !== b) parent[a] = b;
};
const weld = new Map();
for (let i = 0; i < vCount; i++) {
  const k = Math.round(pos[i * 3] * 1000) + ',' + Math.round(pos[i * 3 + 1] * 1000) + ',' + Math.round(pos[i * 3 + 2] * 1000);
  const prev = weld.get(k);
  if (prev === undefined) weld.set(k, i);
  else union(i, prev);
}
for (let t = 0; t < idx.length; t += 3) {
  union(idx[t], idx[t + 1]);
  union(idx[t], idx[t + 2]);
}
const groups = new Map();
for (let t = 0; t < idx.length; t += 3) {
  const root = find(idx[t]);
  let g = groups.get(root);
  if (!g) groups.set(root, (g = { tris: [], verts: new Set() }));
  g.tris.push(idx[t], idx[t + 1], idx[t + 2]);
  g.verts.add(idx[t]).add(idx[t + 1]).add(idx[t + 2]);
}
const comps = [...groups.values()].filter((g) => g.verts.size > 50);
if (comps.length !== 6) throw new Error('expected 6 connected components, found ' + comps.length);

// 2. Metrics per component.
for (const c of comps) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const v of c.verts) for (let d = 0; d < 3; d++) {
    min[d] = Math.min(min[d], pos[v * 3 + d]);
    max[d] = Math.max(max[d], pos[v * 3 + d]);
  }
  c.min = min;
  c.max = max;
  c.height = max[1] - min[1];
  // Base footprint: vertices in the bottom 6% of the height.
  const bMin = [Infinity, Infinity];
  const bMax = [-Infinity, -Infinity];
  for (const v of c.verts) if (pos[v * 3 + 1] <= min[1] + c.height * 0.06) {
    bMin[0] = Math.min(bMin[0], pos[v * 3]);
    bMax[0] = Math.max(bMax[0], pos[v * 3]);
    bMin[1] = Math.min(bMin[1], pos[v * 3 + 2]);
    bMax[1] = Math.max(bMax[1], pos[v * 3 + 2]);
  }
  c.baseCenter = [(bMin[0] + bMax[0]) / 2, (bMin[1] + bMax[1]) / 2];
  c.footprint = Math.max(max[0] - min[0], max[2] - min[2]);
  // Head offset: mean XZ of the upper 40% of vertices relative to the base centre, over footprint.
  let sx = 0, sz = 0, n = 0;
  for (const v of c.verts) if (pos[v * 3 + 1] >= min[1] + c.height * 0.6) {
    sx += pos[v * 3] - c.baseCenter[0];
    sz += pos[v * 3 + 2] - c.baseCenter[1];
    n++;
  }
  c.headOffset = [sx / n, sz / n];
  c.asymmetry = Math.hypot(sx / n, sz / n) / c.footprint;
}

// Identification.
const byHeight = [...comps].sort((a, b) => b.height - a.height);
const id = {};
id.king = byHeight[0];
id.queen = byHeight[1];
const shortTwo = [byHeight[4], byHeight[5]].sort((a, b) => a.footprint - b.footprint);
id.pawn = shortTwo[0];
id.rook = shortTwo[1];
const midTwo = [byHeight[2], byHeight[3]].sort((a, b) => b.asymmetry - a.asymmetry);
id.knight = midTwo[0];
id.bishop = midTwo[1];
if (id.knight.asymmetry < 2 * id.bishop.asymmetry) throw new Error('knight/bishop not clearly separable by asymmetry');

// 3 + 4. Normalise and pack.
const TYPES = ['pawn', 'rook', 'knight', 'bishop', 'queen', 'king'];
const chunks = [];
let binLen = 0;
const out = { asset: { version: '2.0', generator: 'True-Chess tools/split-marble-pieces.mjs' }, scene: 0, scenes: [{ nodes: [] }], nodes: [], meshes: [], accessors: [], bufferViews: [], buffers: [], materials: [{ name: 'marble', pbrMetallicRoughness: { metallicFactor: 0, roughnessFactor: 0.4 } }] };
function pushView(typed, target) {
  const pad = (4 - (binLen % 4)) % 4;
  if (pad) {
    chunks.push(Buffer.alloc(pad));
    binLen += pad;
  }
  const b = Buffer.from(typed.buffer, typed.byteOffset, typed.byteLength);
  out.bufferViews.push({ buffer: 0, byteOffset: binLen, byteLength: b.length, target });
  chunks.push(b);
  binLen += b.length;
  return out.bufferViews.length - 1;
}
function pushAccessor(typed, type, componentType, target, minmax) {
  const view = pushView(typed, target);
  const acc = { bufferView: view, componentType, count: typed.length / NUM[type], type };
  if (minmax) Object.assign(acc, minmax);
  out.accessors.push(acc);
  return out.accessors.length - 1;
}
const report = [];
for (const type of TYPES) {
  const c = id[type];
  const verts = [...c.verts].sort((a, b) => a - b);
  const remap = new Map(verts.map((v, i) => [v, i]));
  const scale = Math.min(TARGET_HEIGHT[type] / c.height, MAX_FOOTPRINT / c.footprint);
  let yaw = 0;
  if (type === 'knight') {
    // Rotate the head-offset direction onto +Z.
    yaw = Math.atan2(c.headOffset[0], c.headOffset[1]) + KNIGHT_EXTRA_YAW;
  }
  const cs = Math.cos(-yaw), sn = Math.sin(-yaw);
  const P = new Float32Array(verts.length * 3);
  const N = nor ? new Float32Array(verts.length * 3) : null;
  const T = uv ? new Float32Array(verts.length * 2) : null;
  const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  verts.forEach((v, i) => {
    const x = (pos[v * 3] - c.baseCenter[0]) * scale;
    const y = (pos[v * 3 + 1] - c.min[1]) * scale;
    const z = (pos[v * 3 + 2] - c.baseCenter[1]) * scale;
    P[i * 3] = x * cs + z * sn;
    P[i * 3 + 1] = y;
    P[i * 3 + 2] = -x * sn + z * cs;
    for (let d = 0; d < 3; d++) {
      mn[d] = Math.min(mn[d], P[i * 3 + d]);
      mx[d] = Math.max(mx[d], P[i * 3 + d]);
    }
    if (N) {
      const nx = nor[v * 3], ny = nor[v * 3 + 1], nz = nor[v * 3 + 2];
      N[i * 3] = nx * cs + nz * sn;
      N[i * 3 + 1] = ny;
      N[i * 3 + 2] = -nx * sn + nz * cs;
    }
    if (T) {
      T[i * 2] = uv[v * 2];
      T[i * 2 + 1] = uv[v * 2 + 1];
    }
  });
  const I = verts.length > 65535 ? new Uint32Array(c.tris.length) : new Uint16Array(c.tris.length);
  c.tris.forEach((v, i) => (I[i] = remap.get(v)));
  const attributes = { POSITION: pushAccessor(P, 'VEC3', 5126, 34962, { min: mn, max: mx }) };
  if (N) attributes.NORMAL = pushAccessor(N, 'VEC3', 5126, 34962);
  if (T) attributes.TEXCOORD_0 = pushAccessor(T, 'VEC2', 5126, 34962);
  const indices = pushAccessor(I, 'SCALAR', I instanceof Uint32Array ? 5125 : 5123, 34963);
  out.meshes.push({ name: type, primitives: [{ attributes, indices, material: 0, mode: 4 }] });
  out.nodes.push({ name: type, mesh: out.meshes.length - 1 });
  out.scenes[0].nodes.push(out.nodes.length - 1);
  report.push(type.padEnd(7) + ' verts=' + String(verts.length).padStart(5) + ' srcHeight=' + c.height.toFixed(1) + ' footprint=' + c.footprint.toFixed(1) + ' asym=' + c.asymmetry.toFixed(3) + ' scale=' + scale.toFixed(5) + ' yawDeg=' + (yaw * 180 / Math.PI).toFixed(1) + ' -> h=' + mx[1].toFixed(3) + ' w=' + (mx[0] - mn[0]).toFixed(3) + ' d=' + (mx[2] - mn[2]).toFixed(3));
}
const pad = (4 - (binLen % 4)) % 4;
if (pad) {
  chunks.push(Buffer.alloc(pad));
  binLen += pad;
}
out.buffers.push({ byteLength: binLen });
let json = Buffer.from(JSON.stringify(out), 'utf8');
const jpad = (4 - (json.length % 4)) % 4;
json = Buffer.concat([json, Buffer.alloc(jpad, 0x20)]);
const bin = Buffer.concat(chunks);
const header = Buffer.alloc(12);
header.writeUInt32LE(0x46546c67, 0);
header.writeUInt32LE(2, 4);
header.writeUInt32LE(12 + 8 + json.length + 8 + bin.length, 8);
const jh = Buffer.alloc(8);
jh.writeUInt32LE(json.length, 0);
jh.writeUInt32LE(0x4e4f534a, 4);
const bh = Buffer.alloc(8);
bh.writeUInt32LE(bin.length, 0);
bh.writeUInt32LE(0x004e4942, 4);
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, Buffer.concat([header, jh, json, bh, bin]));
console.log(report.join('\n'));
console.log('wrote ' + outPath + ' (' + fs.statSync(outPath).size + ' bytes)');
