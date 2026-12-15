export interface Vec3Like {
  x: number;
  y: number;
  z: number;
}

export interface CathedralBounds {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
}

export interface SolidPillar {
  x: number;
  z: number;
  r: number;
  maxY: number;
  isColumn: boolean;
}

/**
 * Interior sanctuary bounds calibrated with near-plane margin (camera.near = 0.10)
 * against the actual GLB wall pilasters (|x|=6.92), end walls (z=-18.94/+18.89),
 * floor (y=0), and vaulted nave/side-aisle ceilings (y=6.95 at |x|>=6, y=9.05 center).
 */
export const CATHEDRAL_BOUNDS: CathedralBounds = {
  minX: -6.54,
  maxX: 6.54,
  minY: 0.36,
  maxY: 8.80,
  minZ: -18.00,
  maxZ: 18.00
};

export const CATHEDRAL_COLUMN_ROWS = [
  { z: -16.65, xAbs: 4.25 },
  { z: -11.85, xAbs: 4.25 },
  { z: -6.85, xAbs: 4.65 },
  { z: 6.85, xAbs: 4.65 },
  { z: 11.85, xAbs: 4.25 },
  { z: 16.65, xAbs: 4.25 }
] as const;

export const CATHEDRAL_SOLID_PILLARS: SolidPillar[] = [
  ...CATHEDRAL_COLUMN_ROWS.flatMap(({ z, xAbs }) => [
    { x: -xAbs, z, r: 0.90, maxY: 9.65, isColumn: true },
    { x: xAbs, z, r: 0.90, maxY: 9.65, isColumn: true }
  ]),
  // Twin braziers at x = +/-3.65 (stone plinth radius 0.64m + iron cage + near-plane clearance)
  { x: -3.65, z: 0.0, r: 0.84, maxY: 2.05, isColumn: false },
  { x: 3.65, z: 0.0, r: 0.84, maxY: 2.05, isColumn: false }
];

export const CAMERA_FLY_KEY_CODES = new Set([
  'KeyW',
  'KeyA',
  'KeyS',
  'KeyD',
  'KeyE',
  'KeyQ',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight'
]);

/**
 * Maps held keyboard codes to local camera fly axes:
 * W/S -> forward/back, D/A -> right/left, E/Q -> up/down, Arrows -> yaw/pitch.
 */
export function computeFlyInputAxes(heldKeys: ReadonlySet<string>): {
  forward: number;
  right: number;
  up: number;
  yaw: number;
  pitch: number;
  sprint: boolean;
} {
  return {
    forward: (heldKeys.has('KeyW') ? 1 : 0) - (heldKeys.has('KeyS') ? 1 : 0),
    right: (heldKeys.has('KeyD') ? 1 : 0) - (heldKeys.has('KeyA') ? 1 : 0),
    up: (heldKeys.has('KeyE') ? 1 : 0) - (heldKeys.has('KeyQ') ? 1 : 0),
    yaw: (heldKeys.has('ArrowLeft') ? 1 : 0) - (heldKeys.has('ArrowRight') ? 1 : 0),
    pitch: (heldKeys.has('ArrowUp') ? 1 : 0) - (heldKeys.has('ArrowDown') ? 1 : 0),
    sprint: heldKeys.has('ShiftLeft') || heldKeys.has('ShiftRight')
  };
}

/**
 * Clamps a camera or orbit-target point inside the cathedral sanctuary volume,
 * accounting for the lowered side-aisle vaults (which drop to y = 6.95 near |x| = 6.5).
 */
export function clampPointToCathedralRoom(pt: Vec3Like, isTarget = false): void {
  const margin = isTarget ? 0.12 : 0.0;
  pt.x = Math.max(CATHEDRAL_BOUNDS.minX - margin, Math.min(CATHEDRAL_BOUNDS.maxX + margin, pt.x));
  pt.z = Math.max(CATHEDRAL_BOUNDS.minZ - margin, Math.min(CATHEDRAL_BOUNDS.maxZ + margin, pt.z));
  const absX = Math.abs(pt.x);
  // Match actual GLB aisle ceiling geometry: 9.05m in nave, stepping down to ~6.65m at outer side walls
  const aisleDrop = Math.max(0, absX - 4.0) * 0.92;
  const localMaxY = Math.min(CATHEDRAL_BOUNDS.maxY, 9.05 - aisleDrop);
  const localMinY = isTarget ? 0.25 : CATHEDRAL_BOUNDS.minY;
  pt.y = Math.max(localMinY, Math.min(localMaxY, pt.y));
}

/**
 * Prevents the camera from clipping into the central Obsidian Altar pedestal (|x|<2.20, |z|<2.10, y<0.72)
 * or chessboard tiles (y=0.775) without abrupt upward teleportation when approaching from the side.
 */
export function resolveAltarCollision(
  prevPos: Vec3Like | null,
  curPos: Vec3Like,
  targetPos: Vec3Like,
  boardSurfaceY: number
): void {
  const ALTAR_TOP_Y = 0.722;
  const ALTAR_HALF_X = 2.40; // 2.20m slab half-width + 0.20m clearance
  const ALTAR_HALF_Z = 2.30; // 2.10m slab half-depth + 0.20m clearance
  const BOARD_HALF_XZ = 1.64;

  if (Math.abs(targetPos.x) < 2.30 && Math.abs(targetPos.z) < 2.20) {
    const minTargetY =
      Math.abs(targetPos.x) < 1.56 && Math.abs(targetPos.z) < 1.56
        ? boardSurfaceY + 0.05
        : ALTAR_TOP_Y + 0.05;
    if (targetPos.y < minTargetY) {
      targetPos.y = minTargetY;
    }
  }

  if (Math.abs(curPos.x) < ALTAR_HALF_X && Math.abs(curPos.z) < ALTAR_HALF_Z) {
    const isOverChessboard = Math.abs(curPos.x) < BOARD_HALF_XZ && Math.abs(curPos.z) < BOARD_HALF_XZ;
    const solidAltarTopY = isOverChessboard ? boardSurfaceY + 0.20 : ALTAR_TOP_Y + 0.20;
    if (curPos.y < solidAltarTopY) {
      const wasAboveAltarSlab =
        prevPos !== null &&
        Math.abs(prevPos.x) < ALTAR_HALF_X - 0.01 &&
        Math.abs(prevPos.z) < ALTAR_HALF_Z - 0.01 &&
        prevPos.y >= ALTAR_TOP_Y;
      if (wasAboveAltarSlab || curPos.y >= ALTAR_TOP_Y + 0.02) {
        curPos.y = Math.max(curPos.y, solidAltarTopY);
      } else {
        const penX = ALTAR_HALF_X - Math.abs(curPos.x);
        const penZ = ALTAR_HALF_Z - Math.abs(curPos.z);
        if (penX < penZ) {
          curPos.x = (curPos.x >= 0 ? 1 : -1) * ALTAR_HALF_X;
        } else {
          curPos.z = (curPos.z >= 0 ? 1 : -1) * ALTAR_HALF_Z;
        }
      }
    }
  }
}

/**
 * Ensures camera and target never collapse onto the same point (which makes lookAt/OrbitControls
 * degenerate and can trigger single-frame orientation flips).
 */
export function ensureMinCameraTargetSeparation(
  camPos: Vec3Like,
  targetPos: Vec3Like,
  minSep = 0.65
): void {
  const dx = camPos.x - targetPos.x;
  const dy = camPos.y - targetPos.y;
  const dz = camPos.z - targetPos.z;
  const dist = Math.hypot(dx, dy, dz);
  if (dist >= minSep) return;
  if (dist > 1e-4) {
    const s = minSep / dist;
    camPos.x = targetPos.x + dx * s;
    camPos.y = targetPos.y + dy * s;
    camPos.z = targetPos.z + dz * s;
  } else {
    camPos.y = targetPos.y + minSep * 0.6;
    camPos.z = targetPos.z + minSep * 0.8;
  }
}

export interface DuelCameraTakeoverContext {
  isCapture: boolean;
  hasActiveTransition: boolean;
  hasHeldCameraKeys: boolean;
  isPointerDragging: boolean;
  /** "Cinematic captures override free cam" setting: the duel takes over even from active user camera input. */
  overrideUserCamera?: boolean;
}

export interface CameraLoopControlState {
  duelCameraActive: boolean;
  hasActiveTransition: boolean;
  hasKeyboardMotion: boolean;
  orbitControlsEnabled: boolean;
}

export type CameraLoopMode = 'duel' | 'transition' | 'keyboard' | 'orbit' | 'idle';

/**
 * Only capture duels should temporarily animate the camera, and never if the user
 * is already mid-transition, flying with keys, or dragging OrbitControls, unless the user setting
 * "cinematic captures override free cam" is on, in which case the duel always takes the camera.
 */
export function shouldDuelTakeCameraControl(ctx: DuelCameraTakeoverContext): boolean {
  if (!ctx.isCapture) return false;
  if (ctx.overrideUserCamera) return true;
  if (ctx.hasActiveTransition || ctx.hasHeldCameraKeys || ctx.isPointerDragging) {
    return false;
  }
  return true;
}

/**
 * Resolves which camera driver owns the current frame. Normal piece moves never
 * freeze camera preset transitions, keyboard flight, or mouse OrbitControls.
 */
export function resolveCameraLoopMode(state: CameraLoopControlState): CameraLoopMode {
  if (state.duelCameraActive) return 'duel';
  if (state.hasActiveTransition) return 'transition';
  if (state.hasKeyboardMotion) return 'keyboard';
  if (state.orbitControlsEnabled) return 'orbit';
  return 'idle';
}

