/**
 * Near-camera depth LOD for coarse marble grit: grit particles within GRIT_LOD_NEAR of the camera
 * are drawn as tiny lit low-poly marble shards (one InstancedMesh, standard material so they take
 * the key light, firelight and environment like the pieces). Beyond that distance grit is not drawn
 * at all and the dust cards carry the look on their own.
 */
import * as THREE from 'three';
import type { ParticleEngine } from './particleEngine.ts';
import { GRIT } from './particlePool.ts';
import { GRIT_LOD_NEAR, gritLodScale } from './cardMath.ts';

export const GRIT_INSTANCE_CAPACITY = 128;

export class GritRenderer {
  readonly mesh: THREE.InstancedMesh;
  private readonly material: THREE.MeshStandardMaterial;
  private readonly geometry: THREE.BufferGeometry;
  private readonly q = new THREE.Quaternion();
  private readonly axis = new THREE.Vector3();
  private readonly p = new THREE.Vector3();
  private readonly s = new THREE.Vector3();
  private readonly m = new THREE.Matrix4();
  private readonly c = new THREE.Color();
  enabled = true;
  near = GRIT_LOD_NEAR;
  drawn = 0;

  private readonly engine: ParticleEngine;

  constructor(engine: ParticleEngine) {
    this.engine = engine;
    // A squashed octahedron reads as a chipped flake of stone at this size; 8 triangles per shard
    this.geometry = new THREE.OctahedronGeometry(0.5, 0);
    this.geometry.scale(1, 0.55, 0.8);
    this.material = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.42, metalness: 0, flatShading: true });
    this.mesh = new THREE.InstancedMesh(this.geometry, this.material, GRIT_INSTANCE_CAPACITY);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.setColorAt(0, this.c.setRGB(1, 1, 1));
    this.mesh.instanceColor!.setUsage(THREE.DynamicDrawUsage);
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = false;
    this.mesh.receiveShadow = false;
    this.mesh.visible = false;
    this.mesh.name = 'particleGritLayer';
    this.mesh.userData.noSoftDepth = true;
  }

  update(camera: THREE.Camera): void {
    const pool = this.engine.pool;
    const n = pool.count;
    let k = 0;
    if (this.enabled) {
      const cp = camera.position;
      for (let i = 0; i < n && k < GRIT_INSTANCE_CAPACITY; i++) {
        if (!(pool.flags[i] & GRIT)) continue;
        const i3 = i * 3;
        const x = pool.pos[i3], y = pool.pos[i3 + 1], z = pool.pos[i3 + 2];
        const lod = gritLodScale(Math.hypot(x - cp.x, y - cp.y, z - cp.z), this.near);
        if (lod <= 0) continue;
        const seed = pool.seed[i];
        const t = pool.t(i);
        // Tumble about a per-shard axis while moving; it keeps its last pose once at rest
        this.axis.set(Math.sin(seed * 40.1), Math.cos(seed * 17.3), Math.sin(seed * 71.9 + 1)).normalize();
        const speed = Math.hypot(pool.vel[i3], pool.vel[i3 + 1], pool.vel[i3 + 2]);
        this.q.setFromAxisAngle(this.axis, seed * 6.283 + pool.age[i] * (4 + 8 * seed) * Math.min(1, speed * 2));
        const sz = pool.size[i] * lod * (t > 0.85 ? (1 - t) / 0.15 : 1);
        this.s.set(sz, sz, sz);
        this.p.set(x, y + sz * 0.25, z);
        this.m.compose(this.p, this.q, this.s);
        this.mesh.setMatrixAt(k, this.m);
        this.c.setRGB(pool.col[i3], pool.col[i3 + 1], pool.col[i3 + 2]);
        this.mesh.setColorAt(k, this.c);
        k++;
      }
    }
    this.drawn = k;
    this.mesh.count = k;
    this.mesh.visible = k > 0;
    if (k > 0) {
      this.mesh.instanceMatrix.clearUpdateRanges();
      this.mesh.instanceMatrix.addUpdateRange(0, k * 16);
      this.mesh.instanceMatrix.needsUpdate = true;
      const ic = this.mesh.instanceColor!;
      ic.clearUpdateRanges();
      ic.addUpdateRange(0, k * 3);
      ic.needsUpdate = true;
    }
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.geometry.dispose();
    this.material.dispose();
  }
}
