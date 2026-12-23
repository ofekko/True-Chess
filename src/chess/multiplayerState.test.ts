import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canRematchOnlineRoom,
  canUserEditHostSettings,
  canUserEditSideSkin,
  clampIncrementSeconds,
  clampTimeSeconds,
  completeMoveOnClock,
  createDualClockState,
  formatClockMs,
  generateRoomCode,
  normalizeLocalMatchConfig,
  normalizeRoomCode,
  resolveDisplayName,
  MAX_DISPLAY_NAME_LENGTH,
  tickDualClock,
  validateUntrustedMovePayload,
} from './multiplayerState.ts';
import { canHumanInteractWithBoard, shouldAutoScheduleAiMove } from './aiGameLoop.ts';

test('room code generator & validator produce safe 6-char codes', () => {
  const code = generateRoomCode(() => 0.15);
  assert.equal(code.length, 6);
  assert.equal(normalizeRoomCode(`  ${code.toLowerCase()} `), code);
  assert.equal(normalizeRoomCode('BAD0O1'), null);
  assert.equal(normalizeRoomCode('ABC'), null);
});

test('time control clamping bounds player clocks and increment safely', () => {
  assert.equal(clampTimeSeconds(1, 600), 15);
  assert.equal(clampTimeSeconds(999999, 600), 10800);
  assert.equal(clampTimeSeconds('bad', 300), 300);
  assert.equal(clampIncrementSeconds(-5, 0), 0);
  assert.equal(clampIncrementSeconds(500, 0), 180);
  assert.equal(clampIncrementSeconds(5, 0), 5);
});

test('dual chess clock ticks active side, applies increment, and flags at zero', () => {
  let clk = createDualClockState({ enabled: true, whiteSeconds: 30, blackSeconds: 60, incrementSeconds: 2 }, 1000);
  // Before first move, clock stays idle even as time passes
  clk = tickDualClock(clk, 5000);
  assert.equal(clk.whiteMs, 30_000);
  assert.equal(clk.blackMs, 60_000);

  // White completes first move -> White gets +2s increment, Black clock starts
  clk = completeMoveOnClock(clk, 'w', 5000, false);
  assert.equal(clk.whiteMs, 32_000);
  assert.equal(clk.activeColor, 'b');
  assert.equal(clk.running, true);

  // Black thinks for 10s
  clk = tickDualClock(clk, 15_000);
  assert.equal(clk.blackMs, 50_000);
  assert.equal(clk.flaggedColor, null);

  // Black runs out of time
  clk = tickDualClock(clk, 80_000);
  assert.equal(clk.blackMs, 0);
  assert.equal(clk.flaggedColor, 'b');
  assert.equal(clk.running, false);

  assert.equal(formatClockMs(125_000), '02:05');
  assert.equal(formatClockMs(9_450), '0:09.4');
  assert.equal(formatClockMs(3_661_000), '1:01:01');
});

test('validateUntrustedMovePayload rejects out-of-turn, bad sequence, out-of-bounds, and bad promotion', () => {
  const valid = validateUntrustedMovePayload(
    { seq: 1, color: 'w', from: { r: 6, c: 4 }, to: { r: 4, c: 4 }, promotion: null },
    1,
    'w'
  );
  assert.equal(valid.ok, true);

  assert.equal(
    validateUntrustedMovePayload({ seq: 2, color: 'w', from: { r: 6, c: 4 }, to: { r: 4, c: 4 } }, 1, 'w').ok,
    false
  );
  assert.equal(
    validateUntrustedMovePayload({ seq: 1, color: 'b', from: { r: 6, c: 4 }, to: { r: 4, c: 4 } }, 1, 'w').ok,
    false
  );
  assert.equal(
    validateUntrustedMovePayload({ seq: 1, color: 'w', from: { r: 6, c: 8 }, to: { r: 4, c: 4 } }, 1, 'w').ok,
    false
  );
  assert.equal(
    validateUntrustedMovePayload({ seq: 1, color: 'w', from: { r: 1, c: 0 }, to: { r: 0, c: 0 }, promotion: 'king' }, 1, 'w').ok,
    false
  );
});

test('authorization helpers restrict host settings and per-side skins strictly', () => {
  const seats = { whiteUid: 'uid-white', blackUid: 'uid-black' };
  assert.equal(canUserEditSideSkin('uid-white', 'w', seats), true);
  assert.equal(canUserEditSideSkin('uid-white', 'b', seats), false);
  assert.equal(canUserEditSideSkin('uid-black', 'b', seats), true);
  assert.equal(canUserEditSideSkin(null, 'w', seats), false);

  assert.equal(canUserEditHostSettings('uid-white', 'uid-white'), true);
  assert.equal(canUserEditHostSettings('uid-black', 'uid-white'), false);
});

test('local Pass & Play normalizes settings and blocks AI moves while allowing both players to move', () => {
  const cfg = normalizeLocalMatchConfig({
    whiteSkin: 'animated',
    blackSkin: 'copper-slate',
    autoFlipCamera: true,
    hostSettings: {
      boardSkin: 'carrara-green',
      disablePieceAnimations: false,
      disableCinematicCaptures: true,
      cinematicOverrideFreeCam: true,
      timeControl: { enabled: true, whiteSeconds: 300, blackSeconds: 180, incrementSeconds: 2 },
    },
  });
  assert.equal(cfg.whiteSkin, 'animated');
  assert.equal(cfg.blackSkin, 'copper-slate');
  assert.equal(cfg.hostSettings.boardSkin, 'carrara-green');
  assert.equal(cfg.autoFlipCamera, true);

  assert.equal(
    shouldAutoScheduleAiMove({
      gameOver: false,
      isAnimatingMove: false,
      aiThinking: false,
      preMoveHighlightActive: false,
      scriptedGameActive: false,
      gameMode: 'local',
      aiAutoPlay: true,
      aiSelfPlay: false,
      currentTurn: 'b',
      playerColor: 'w',
    }),
    false
  );
  assert.equal(
    canHumanInteractWithBoard({
      isAnimatingMove: false,
      gameOver: false,
      gameMode: 'local',
      aiSelfPlay: false,
      currentTurn: 'b',
      playerColor: 'w',
      scriptedGameActive: false,
      aiPending: false,
    }),
    true
  );
});

test('timed online game start runs White clock immediately without deducting Black time', () => {
  // Timed online game enters playing -> White clock starts immediately at T=1000
  let clk = createDualClockState(
    { enabled: true, whiteSeconds: 60, blackSeconds: 60, incrementSeconds: 2 },
    1000,
    true
  );
  assert.equal(clk.running, true);
  assert.equal(clk.activeColor, 'w');

  // White thinks for 8s before move 1 -> only White loses time, Black stays at full 60s
  clk = tickDualClock(clk, 9000);
  assert.equal(clk.whiteMs, 52_000);
  assert.equal(clk.blackMs, 60_000);
  assert.equal(clk.flaggedColor, null);

  // White makes move 1 at T=11000 -> -2s more elapsed, +2s increment = 52s; Black still full 60s and now active
  clk = completeMoveOnClock(clk, 'w', 11_000, false);
  assert.equal(clk.whiteMs, 52_000);
  assert.equal(clk.blackMs, 60_000);
  assert.equal(clk.activeColor, 'b');
  assert.equal(clk.running, true);

  // Untimed game never runs even with startRunning=true
  const untimed = createDualClockState(
    { enabled: false, whiteSeconds: 600, blackSeconds: 600, incrementSeconds: 0 },
    1000,
    true
  );
  assert.equal(untimed.running, false);
});

test('canRematchOnlineRoom only allows rematch once ended with both seats filled', () => {
  assert.equal(canRematchOnlineRoom('waiting', 'w1', null), false);
  assert.equal(canRematchOnlineRoom('waiting', 'w1', 'b1'), false);
  assert.equal(canRematchOnlineRoom('playing', 'w1', 'b1'), false);
  assert.equal(canRematchOnlineRoom('ended', 'w1', null), false);
  assert.equal(canRematchOnlineRoom('ended', null, 'b1'), false);
  assert.equal(canRematchOnlineRoom('ended', 'w1', 'b1'), true);
});

test('resolveDisplayName sanitizes, clamps to 40 chars, and falls back to profile or Guest', () => {
  assert.equal(resolveDisplayName('  Ofek   K  '), 'Ofek K');
  assert.equal(resolveDisplayName('x'.repeat(60)).length, MAX_DISPLAY_NAME_LENGTH);
  assert.equal(resolveDisplayName('a'.repeat(39) + ' 😀').length <= MAX_DISPLAY_NAME_LENGTH, true);
  assert.equal(resolveDisplayName('a'.repeat(39) + ' 😀').includes('\uFFFD'), false);
  assert.equal(resolveDisplayName('', { displayName: 'Google Name', email: 'mail@example.com' }), 'Google Name');
  assert.equal(resolveDisplayName('   ', { displayName: null, email: 'mail@example.com' }), 'mail');
  assert.equal(resolveDisplayName(undefined, { displayName: null, email: null }), 'Guest');
  assert.equal(resolveDisplayName(undefined, null), 'Guest');
  assert.equal(resolveDisplayName('😀'.repeat(30)).length, MAX_DISPLAY_NAME_LENGTH);
  assert.equal(resolveDisplayName('y'.repeat(45), { displayName: 'Google Name' }).length, MAX_DISPLAY_NAME_LENGTH);
});
