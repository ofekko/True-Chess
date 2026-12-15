import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CATHEDRAL_LIGHTING_PALETTE,
  POST_PROCESS_CONFIG,
  computeBrazierFlickerSample,
  computeCaptureDuelFov,
  computeContactShadowTransform,
  generateStonePbrBuffers,
  type StoneMaterialKind
} from './visualConfig';

test('generateStonePbrBuffers produces valid tileable RGBA PBR maps for all 6 stone & metal types', () => {
  const kinds: StoneMaterialKind[] = [
    'white-marble',
    'black-obsidian',
    'white-tile',
    'black-tile',
    'gilded-gold',
    'forged-steel'
  ];

  for (const kind of kinds) {
    const size = 64;
    const buffers = generateStonePbrBuffers(kind, size);
    assert.equal(buffers.size, size);
    assert.equal(buffers.albedo.length, size * size * 4);
    assert.equal(buffers.normal.length, size * size * 4);
    assert.equal(buffers.roughness.length, size * size * 4);

    // Verify normal map Z component faces upward (>128) and alpha is opaque
    let minNormalZ = 255;
    let minRough = 255;
    let maxRough = 0;
    for (let i = 0; i < size * size; i++) {
      const p4 = i * 4;
      assert.equal(buffers.albedo[p4 + 3], 255);
      assert.equal(buffers.normal[p4 + 3], 255);
      minNormalZ = Math.min(minNormalZ, buffers.normal[p4 + 2]);
      const r = buffers.roughness[p4];
      minRough = Math.min(minRough, r);
      maxRough = Math.max(maxRough, r);
    }

    assert.ok(minNormalZ >= 128, `${kind} normal Z inverted (${minNormalZ})`);
    assert.ok(maxRough > minRough, `${kind} roughness should vary across surface`);
  }
});

test('Black obsidian material retains visible form luminance rather than pure crushed black', () => {
  const buf = generateStonePbrBuffers('black-obsidian', 64);
  let sumLuma = 0;
  const count = 64 * 64;
  for (let i = 0; i < count; i++) {
    const p4 = i * 4;
    sumLuma += (buf.albedo[p4] + buf.albedo[p4 + 1] + buf.albedo[p4 + 2]) / 3;
  }
  const avgLuma = sumLuma / count;
  assert.ok(avgLuma >= 22 && avgLuma <= 85, `Expected dark-yet-legible obsidian luma, got ${avgLuma}`);
});

test('Contact shadow transform grounds pieces cleanly and fades during high knight leaps', () => {
  const grounded = computeContactShadowTransform(0.775, 0.775, 'queen', true);
  assert.equal(grounded.visible, true);
  assert.ok(grounded.opacity > 0.4 && grounded.opacity < 0.6);
  assert.ok(grounded.y > 0.775 && grounded.y < 0.78);

  const leaping = computeContactShadowTransform(0.775 + 0.45, 0.775, 'knight', true);
  assert.equal(leaping.visible, true);
  assert.ok(leaping.opacity < grounded.opacity);
  assert.ok(leaping.scale > grounded.scale);

  const hidden = computeContactShadowTransform(0.775, 0.775, 'pawn', false);
  assert.equal(hidden.visible, false);
  assert.equal(hidden.opacity, 0);
});

test('Capture duel FOV modulation zooms subtly in combat and strictly restores baseFov at rest', () => {
  assert.equal(computeCaptureDuelFov(40, false, 'idle', 0), 40);
  const peakZoom = computeCaptureDuelFov(40, true, 'strike', 0.5);
  assert.ok(peakZoom < 37 && peakZoom >= 34.5, `Unexpected duel FOV ${peakZoom}`);
  const restored = computeCaptureDuelFov(40, true, 'return', 1);
  assert.equal(restored, 40);
});

test('Brazier flicker and lighting palette stay within physically plausible bounds', () => {
  assert.ok(POST_PROCESS_CONFIG.bloomThreshold >= 0.9, 'Bloom threshold must protect stone from glowing');
  assert.ok(CATHEDRAL_LIGHTING_PALETTE.exposure >= 1.0 && CATHEDRAL_LIGHTING_PALETTE.exposure <= 1.35);
  const f1 = computeBrazierFlickerSample(1.25, 0, 4.35);
  const f2 = computeBrazierFlickerSample(2.75, 1, 4.35);
  assert.ok(f1.intensity > 3.5 && f1.intensity < 5.5);
  assert.ok(f2.warmShift >= 0 && f2.warmShift <= 1);
});
