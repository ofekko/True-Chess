import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { maxScreenDisplacementPx, shouldRunMotionBlur, shutterForIntensity, MOTION_MIN_PX } from './motionBlur.ts';
import { prepassSize, PREPASS_MAX_WIDTH } from './geometryPrepass.ts';
import { fillIntensities, isRealisticLightingActive, REALISTIC_LIGHTING_CONFIG } from './realisticLighting.ts';

function viewProjFor(position: THREE.Vector3, target: THREE.Vector3): THREE.Matrix4 {
  const cam = new THREE.PerspectiveCamera(40, 16 / 9, 0.1, 65);
  cam.position.copy(position);
  cam.lookAt(target);
  cam.updateMatrixWorld();
  cam.updateProjectionMatrix();
  return new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
}

const BOARD_POINTS = [new THREE.Vector3(0, 0.78, 0), new THREE.Vector3(1.36, 0.78, 1.36), new THREE.Vector3(-1.36, 0.78, -1.36)];

test('shutter follows the intensity setting, clamped to 0..1', () => {
  assert.equal(shutterForIntensity(0.35), 0.35);
  assert.equal(shutterForIntensity(-1), 0);
  assert.equal(shutterForIntensity(4), 1);
  assert.equal(shutterForIntensity(NaN), 0);
});

test('camera displacement: zero for a still camera, grows with camera motion', () => {
  const target = new THREE.Vector3(0, 0.85, -0.15);
  const a = viewProjFor(new THREE.Vector3(0, 2.22, 2.72), target);
  assert.equal(maxScreenDisplacementPx(a, a, BOARD_POINTS, 1920, 1080), 0);
  const small = viewProjFor(new THREE.Vector3(0.002, 2.22, 2.72), target);
  const big = viewProjFor(new THREE.Vector3(0.08, 2.22, 2.72), target);
  const dSmall = maxScreenDisplacementPx(a, small, BOARD_POINTS, 1920, 1080);
  const dBig = maxScreenDisplacementPx(a, big, BOARD_POINTS, 1920, 1080);
  assert.ok(dSmall > 0 && dSmall < 3, 'tiny orbit drift is a pixel or so: ' + dSmall);
  assert.ok(dBig > 20, 'a fast orbit step moves the board tens of pixels: ' + dBig);
  // scales with resolution
  assert.ok(Math.abs(maxScreenDisplacementPx(a, big, BOARD_POINTS, 960, 540) * 2 - dBig) < 1e-6);
});

test('points behind the camera are ignored', () => {
  const a = viewProjFor(new THREE.Vector3(0, 2, 3), new THREE.Vector3(0, 0.8, 0));
  const b = viewProjFor(new THREE.Vector3(0.1, 2, 3), new THREE.Vector3(0, 0.8, 0));
  assert.equal(maxScreenDisplacementPx(a, b, [new THREE.Vector3(0, 2, 10)], 1000, 1000), 0);
});

test('motion blur runs only when enabled and something moves', () => {
  const base = { enabled: true, intensity: 0.35, sceneMoving: false, cameraMotionPx: 0 };
  assert.equal(shouldRunMotionBlur(base), false, 'still scene, still camera: no passes');
  assert.equal(shouldRunMotionBlur({ ...base, sceneMoving: true }), true);
  assert.equal(shouldRunMotionBlur({ ...base, cameraMotionPx: 10 }), true);
  assert.equal(shouldRunMotionBlur({ ...base, cameraMotionPx: (MOTION_MIN_PX / 0.35) * 0.9 }), false, 'sub-pixel blur is skipped');
  assert.equal(shouldRunMotionBlur({ ...base, enabled: false, sceneMoving: true, cameraMotionPx: 50 }), false);
  assert.equal(shouldRunMotionBlur({ ...base, intensity: 0, sceneMoving: true }), false);
});

test('prepass is half resolution, capped for very wide buffers', () => {
  assert.deepEqual(prepassSize(1920, 1080), { width: 960, height: 540 });
  assert.deepEqual(prepassSize(960, 600), { width: 480, height: 300 });
  const wide = prepassSize(3840, 2160);
  assert.equal(wide.width, PREPASS_MAX_WIDTH);
  assert.equal(wide.height, 720);
  assert.deepEqual(prepassSize(0, 0), { width: 1, height: 1 });
});

test('realistic lighting is never active on software WebGL', () => {
  assert.equal(isRealisticLightingActive(true, false), true);
  assert.equal(isRealisticLightingActive(true, true), false);
  assert.equal(isRealisticLightingActive(false, false), false);
});

test('fill lights: unchanged when off, scaled down (not removed) when the bounce takes over', () => {
  const base = { hemi: 0.4, southFill: 0.36 };
  assert.deepEqual(fillIntensities(base, false), base);
  const on = fillIntensities(base, true);
  assert.ok(Math.abs(on.hemi - 0.4 * REALISTIC_LIGHTING_CONFIG.hemiFillScale) < 1e-9);
  assert.ok(on.hemi > 0 && on.hemi < base.hemi);
  assert.ok(on.southFill > 0 && on.southFill < base.southFill);
});
