import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { restHeadingForColor, setUprightHeading } from './heading.ts';

function forwardOf(obj: THREE.Object3D): THREE.Vector3 {
  return new THREE.Vector3(0, 0, 1).applyQuaternion(obj.quaternion);
}

/** A white root that went through a quaternion write (what the skin rebuild does). */
function rebuiltWhiteRoot(): THREE.Object3D {
  const old = new THREE.Object3D();
  setUprightHeading(old, restHeadingForColor('w'));
  const root = new THREE.Object3D();
  root.quaternion.copy(old.quaternion);
  return root;
}

test('rest heading faces the opponent: white (+Z side) faces -Z, black (-Z side) faces +Z', () => {
  const w = new THREE.Object3D();
  const b = new THREE.Object3D();
  setUprightHeading(w, restHeadingForColor('w'));
  setUprightHeading(b, restHeadingForColor('b'));
  assert.ok(forwardOf(w).z < -0.999);
  assert.ok(forwardOf(b).z > 0.999);
});

test('root cause: a quaternion write on a yaw-π root leaves Euler (π, 0, π), so rotation.y alone mirrors the heading', () => {
  const root = rebuiltWhiteRoot();
  assert.ok(Math.abs(Math.abs(root.rotation.x) - Math.PI) < 1e-6, 'Euler x re-derived as π');
  assert.ok(Math.abs(Math.abs(root.rotation.z) - Math.PI) < 1e-6, 'Euler z re-derived as π');
  root.rotation.y = Math.PI; // the old engine write after every move
  assert.ok(forwardOf(root).z > 0.999, 'old write turns white to face its own side (+Z)');
});

test('setUprightHeading is correct after quaternion writes, for every heading and both colours', () => {
  for (const color of ['w', 'b']) {
    for (let h = -Math.PI; h <= Math.PI + 1e-9; h += Math.PI / 8) {
      const root = rebuiltWhiteRoot();
      setUprightHeading(root, h);
      const f = forwardOf(root);
      assert.ok(Math.abs(f.x - Math.sin(h)) < 1e-6 && Math.abs(f.z - Math.cos(h)) < 1e-6, `heading ${h}`);
      assert.ok(Math.abs(new THREE.Vector3(0, 1, 0).applyQuaternion(root.quaternion).y - 1) < 1e-9, 'upright');
      // and back to the rest facing after the move
      setUprightHeading(root, restHeadingForColor(color));
      assert.ok(forwardOf(root).z * (color === 'w' ? -1 : 1) > 0.999);
    }
  }
});
