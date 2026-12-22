import test from 'node:test';
import assert from 'node:assert/strict';
import {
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
