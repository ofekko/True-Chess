import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CAMERA_FLY_KEY_CODES,
  CATHEDRAL_BOUNDS,
  CATHEDRAL_SOLID_PILLARS,
  clampPointToCathedralRoom,
  computeFlyInputAxes,
  ensureMinCameraTargetSeparation,
  resolveAltarCollision,
  resolveCameraLoopMode,
  shouldDuelTakeCameraControl
} from './cameraController';

test('CAMERA_FLY_KEY_CODES replaces R/F with E/Q for vertical camera flight', () => {
  assert.equal(CAMERA_FLY_KEY_CODES.has('KeyE'), true);
  assert.equal(CAMERA_FLY_KEY_CODES.has('KeyQ'), true);
  assert.equal(CAMERA_FLY_KEY_CODES.has('KeyR'), false);
  assert.equal(CAMERA_FLY_KEY_CODES.has('KeyF'), false);

  const upAxes = computeFlyInputAxes(new Set(['KeyE', 'ShiftLeft']));
  assert.equal(upAxes.up, 1);
  assert.equal(upAxes.sprint, true);

  const downAxes = computeFlyInputAxes(new Set(['KeyQ', 'KeyW']));
  assert.equal(downAxes.up, -1);
  assert.equal(downAxes.forward, 1);
  assert.equal(downAxes.sprint, false);

  // Legacy R/F keys do not trigger vertical movement
  const legacyAxes = computeFlyInputAxes(new Set(['KeyR', 'KeyF']));
  assert.equal(legacyAxes.up, 0);
});

test('clampPointToCathedralRoom keeps camera below side-aisle ceiling vault and inside walls', () => {
  const aisleCam = { x: 6.5, y: 8.5, z: 0 };
  clampPointToCathedralRoom(aisleCam, false);
  assert.ok(aisleCam.x <= CATHEDRAL_BOUNDS.maxX);
  assert.ok(aisleCam.y <= 6.8, `Expected side aisle camera Y <= 6.8, got ${aisleCam.y}`);

  const floorCam = { x: 0, y: -1.0, z: 0 };
  clampPointToCathedralRoom(floorCam, false);
  assert.ok(floorCam.y >= CATHEDRAL_BOUNDS.minY);
});

test('brazier solid pillars include clearance for stone plinth and near-plane', () => {
  const braziers = CATHEDRAL_SOLID_PILLARS.filter((p) => !p.isColumn);
  assert.equal(braziers.length, 2);
  for (const b of braziers) {
    assert.ok(b.r >= 0.80, `Expected brazier radius >= 0.80, got ${b.r}`);
  }
});

test('resolveAltarCollision pushes camera smoothly out of altar side without snapping upward', () => {
  const prev = { x: 2.55, y: 0.55, z: 0.5 };
  const cur = { x: 2.30, y: 0.55, z: 0.5 };
  const target = { x: 0, y: 0.85, z: 0 };
  resolveAltarCollision(prev, cur, target, 0.775);
  assert.ok(cur.x >= 2.39, `Expected camera pushed horizontally out of altar, got x=${cur.x}`);
  assert.equal(cur.y, 0.55);
});

test('ensureMinCameraTargetSeparation prevents zero-distance degenerate lookAt', () => {
  const cam = { x: 1.0, y: 2.0, z: 1.0 };
  const target = { x: 1.0, y: 2.0, z: 1.0 };
  ensureMinCameraTargetSeparation(cam, target, 0.65);
  const dist = Math.hypot(cam.x - target.x, cam.y - target.y, cam.z - target.z);
  assert.ok(dist >= 0.64);
});

test('shouldDuelTakeCameraControl yields when user is already changing camera or move is non-capture', () => {
  assert.equal(
    shouldDuelTakeCameraControl({
      isCapture: false,
      hasActiveTransition: false,
      hasHeldCameraKeys: false,
      isPointerDragging: false
    }),
    false
  );
  assert.equal(
    shouldDuelTakeCameraControl({
      isCapture: true,
      hasActiveTransition: true,
      hasHeldCameraKeys: false,
      isPointerDragging: false
    }),
    false
  );
  assert.equal(
    shouldDuelTakeCameraControl({
      isCapture: true,
      hasActiveTransition: false,
      hasHeldCameraKeys: true,
      isPointerDragging: false
    }),
    false
  );
  assert.equal(
    shouldDuelTakeCameraControl({
      isCapture: true,
      hasActiveTransition: false,
      hasHeldCameraKeys: false,
      isPointerDragging: false
    }),
    true
  );
});

test('resolveCameraLoopMode never blocks transitions, keyboard flight, or orbit when duel camera is inactive', () => {
  assert.equal(
    resolveCameraLoopMode({
      duelCameraActive: false,
      hasActiveTransition: true,
      hasKeyboardMotion: false,
      orbitControlsEnabled: true
    }),
    'transition'
  );
  assert.equal(
    resolveCameraLoopMode({
      duelCameraActive: false,
      hasActiveTransition: false,
      hasKeyboardMotion: true,
      orbitControlsEnabled: true
    }),
    'keyboard'
  );
  assert.equal(
    resolveCameraLoopMode({
      duelCameraActive: false,
      hasActiveTransition: false,
      hasKeyboardMotion: false,
      orbitControlsEnabled: true
    }),
    'orbit'
  );
  assert.equal(
    resolveCameraLoopMode({
      duelCameraActive: true,
      hasActiveTransition: false,
      hasKeyboardMotion: false,
      orbitControlsEnabled: false
    }),
    'duel'
  );
});


test('shouldDuelTakeCameraControl: override setting lets a capture take over active free-cam, never a normal move', () => {
  const busy = { hasActiveTransition: true, hasHeldCameraKeys: true, isPointerDragging: true };
  assert.equal(shouldDuelTakeCameraControl({ isCapture: true, ...busy, overrideUserCamera: true }), true);
  assert.equal(shouldDuelTakeCameraControl({ isCapture: true, ...busy, overrideUserCamera: false }), false);
  assert.equal(shouldDuelTakeCameraControl({ isCapture: true, ...busy }), false);
  assert.equal(shouldDuelTakeCameraControl({ isCapture: false, ...busy, overrideUserCamera: true }), false);
});

