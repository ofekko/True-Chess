import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createMoveSfxSelector, MOVE_SFX_FILES, MoveSfxPlayer } from './moveSfxPlayer.ts';

test('All 9 attached .opus move SFX files exist in public/assets/aistudio', () => {
  assert.equal(MOVE_SFX_FILES.length, 9);
  for (const rel of MOVE_SFX_FILES) {
    const abs = path.join(process.cwd(), 'public', rel);
    assert.ok(fs.existsSync(abs), `Missing move SFX asset: ${abs}`);
    assert.ok(fs.statSync(abs).size > 500, `Unexpectedly tiny audio asset: ${abs}`);
  }
});

test('createMoveSfxSelector visits all 9 clips per cycle and avoids back-to-back repeats', () => {
  let seed = 42;
  const deterministicRng = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
  const next = createMoveSfxSelector(9, deterministicRng);

  const cycle1 = Array.from({ length: 9 }, () => next());
  assert.equal(new Set(cycle1).size, 9, 'First cycle should cover all 9 clips once');

  let prev = cycle1[8];
  for (let i = 0; i < 27; i++) {
    const cur = next();
    assert.notEqual(cur, prev, 'Should never repeat the exact same SFX back-to-back');
    prev = cur;
  }
});

test('MoveSfxPlayer tracks playback telemetry cleanly in non-browser environment', () => {
  const player = new MoveSfxPlayer();
  const idx1 = player.playMoveSound();
  const idx2 = player.playMoveSound();
  assert.notEqual(idx1, null);
  assert.notEqual(idx2, null);
  assert.notEqual(idx1, idx2);

  const status = player.getStatus();
  assert.equal(status.totalClips, 9);
  assert.equal(status.playCount, 2);
  assert.equal(status.lastPlayedIndex, idx2);
  assert.equal(status.lastPlayedFile, MOVE_SFX_FILES[idx2!]);
});
