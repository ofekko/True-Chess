/**
 * Piece root heading helpers. A piece root is only ever rotated about +Y (yaw), and its yaw must be
 * written with all three Euler angles (rotation.set(0, h, 0)), never as `rotation.y = h` alone.
 *
 * Why: three.js keeps Object3D.rotation (Euler XYZ) and .quaternion in sync. Any quaternion write on a
 * root yawed by π (white's rest pose) — e.g. `root.quaternion.copy(old.quaternion)` in the skin rebuild —
 * re-derives the Euler as (π, 0, π). Writing only `.y = h` afterwards keeps x = z = π, and
 * Rx(π)·Ry(h)·Rz(π) = Ry(π − h): every later heading is mirrored, so white's rest heading π becomes 0
 * and the pieces face their own side.
 */

export interface YawObject {
  rotation: { set(x: number, y: number, z: number, order?: 'XYZ'): unknown };
}

/** Rest heading (rad about +Y, measured from +Z) that faces the opponent: white sits at +Z and faces -Z. */
export function restHeadingForColor(color: string): number {
  return color === 'w' ? Math.PI : 0;
}

/** Sets an upright root's yaw, clearing any (π, y, π)-style Euler aliasing left by quaternion writes. */
export function setUprightHeading(obj: YawObject, heading: number): void {
  obj.rotation.set(0, heading, 0, 'XYZ');
}
