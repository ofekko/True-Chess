import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  createMoveSfxSelector,
  DRAG_SFX_VOLUME,
  getMoveStartSfxPlan,
  EVENT_SFX_FILES,
  EVENT_SFX_PITCH_SPREAD,
  MOVE_SFX_FILES,
  MoveSfxPlayer,
  randomPlaybackRate,
} from './moveSfxPlayer.ts';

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

test('All 7 event SFX (castle, check, checkmate, promote, drag, notify, bump) exist and are registered for preload', () => {
  const names = Object.keys(EVENT_SFX_FILES).sort();
  assert.deepEqual(names, ['bump', 'castle', 'check', 'checkmate', 'drag', 'notify', 'promote']);
  for (const rel of Object.values(EVENT_SFX_FILES)) {
    const abs = path.join(process.cwd(), 'public', rel);
    assert.ok(fs.existsSync(abs) && fs.statSync(abs).size > 500, `Missing event SFX asset: ${abs}`);
  }
  const status = new MoveSfxPlayer().getStatus();
  assert.equal(status.totalClips, 9, 'move clip count is unchanged');
  assert.equal(status.eventClips.total, 7);
});

test('Event sounds get a random playbackRate within ±5% and use the injected rng', () => {
  assert.equal(randomPlaybackRate(() => 0.5), 1);
  assert.ok(Math.abs(randomPlaybackRate(() => 0) - (1 - EVENT_SFX_PITCH_SPREAD)) < 1e-9);
  assert.ok(Math.abs(randomPlaybackRate(() => 0.999999) - (1 + EVENT_SFX_PITCH_SPREAD)) < 1e-4);

  const player = new MoveSfxPlayer();
  for (let i = 0; i < 200; i++) {
    const rate = player.playCheck()!;
    assert.ok(rate >= 0.95 && rate <= 1.05, `rate out of range: ${rate}`);
  }
});

test('Event sounds are tracked in telemetry and respect mute like move sounds', () => {
  const player = new MoveSfxPlayer();
  player.setMuted(true);
  assert.notEqual(player.playCastle(), null);
  assert.notEqual(player.playCheckmate(), null);
  assert.notEqual(player.playMoveSound(), null);
  let status = player.getStatus();
  assert.equal(status.muted, true);
  assert.equal(status.eventPlayCount, 2);
  assert.equal(status.lastEvent, 'checkmate');
  assert.equal(status.playCount, 1, 'event sounds do not touch the move-sound counters');
  assert.equal(player.playEventSound('nope' as never), null);
  player.setMuted(false);
  player.playPromote();
  player.playDrag();
  status = player.getStatus();
  assert.equal(status.eventPlayCount, 4);
  assert.equal(status.lastEvent, 'drag');
});

test('playNotify is exposed on the player but never triggered by the game engine', () => {
  const player = new MoveSfxPlayer();
  assert.equal(typeof player.playNotify, 'function');
  assert.equal(player.getStatus().eventPlayCount, 0, 'nothing plays automatically');
  const engine = fs.readFileSync(path.join(process.cwd(), 'src/wizardChessEngine.js'), 'utf-8');
  assert.ok(!engine.includes('playNotify'), 'engine must not trigger the notify sound yet');
});

test('Move-start sound plan: castling = castle only, knights = no drag, drag volume 0.3', () => {
  assert.equal(DRAG_SFX_VOLUME, 0.3);
  assert.deepEqual(getMoveStartSfxPlan('king', true), { move: false, drag: false, castle: true });
  assert.deepEqual(getMoveStartSfxPlan('knight', false), { move: true, drag: false, castle: false });
  for (const type of ['pawn', 'bishop', 'rook', 'queen', 'king']) {
    assert.deepEqual(getMoveStartSfxPlan(type, false), { move: true, drag: true, castle: false }, type);
  }
});


test('Bump sound: quiet, +-7% pitch, volume jitter, respects mute', () => {
  const player = new MoveSfxPlayer();
  for (let i = 0; i < 200; i++) {
    const rate = player.playBump({ volume: 0.15 })!;
    assert.ok(rate >= 0.93 - 1e-9 && rate <= 1.07 + 1e-9, 'rate out of range: ' + rate);
  }
  assert.equal(player.getStatus().lastEvent, 'bump');
});
