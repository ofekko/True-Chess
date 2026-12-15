import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canHumanInteractWithBoard,
  getAiMoveScheduleDelayMs,
  shouldAutoScheduleAiMove
} from './aiGameLoop';

test('shouldAutoScheduleAiMove plays both White and Black turns when aiSelfPlay is enabled', () => {
  const base = {
    gameOver: false,
    isAnimatingMove: false,
    aiThinking: false,
    preMoveHighlightActive: false,
    scriptedGameActive: false,
    gameMode: 'single' as const,
    aiAutoPlay: true,
    aiSelfPlay: true,
    playerColor: 'w' as const
  };

  assert.equal(shouldAutoScheduleAiMove({ ...base, currentTurn: 'w' }), true);
  assert.equal(shouldAutoScheduleAiMove({ ...base, currentTurn: 'b' }), true);
  assert.equal(shouldAutoScheduleAiMove({ ...base, aiAutoPlay: false, currentTurn: 'w' }), true);
  assert.equal(shouldAutoScheduleAiMove({ ...base, gameOver: true, currentTurn: 'w' }), false);
  assert.equal(shouldAutoScheduleAiMove({ ...base, isAnimatingMove: true, currentTurn: 'b' }), false);
  assert.equal(shouldAutoScheduleAiMove({ ...base, aiThinking: true, currentTurn: 'b' }), false);
});

test('shouldAutoScheduleAiMove plays only opponent turn when aiSelfPlay is disabled', () => {
  const base = {
    gameOver: false,
    isAnimatingMove: false,
    aiThinking: false,
    preMoveHighlightActive: false,
    scriptedGameActive: false,
    gameMode: 'single' as const,
    aiAutoPlay: true,
    aiSelfPlay: false,
    playerColor: 'w' as const
  };

  assert.equal(shouldAutoScheduleAiMove({ ...base, currentTurn: 'w' }), false);
  assert.equal(shouldAutoScheduleAiMove({ ...base, currentTurn: 'b' }), true);
  assert.equal(
    shouldAutoScheduleAiMove({ ...base, playerColor: 'b', currentTurn: 'w' }),
    true
  );
  assert.equal(
    shouldAutoScheduleAiMove({ ...base, playerColor: 'b', currentTurn: 'b' }),
    false
  );
});

test('canHumanInteractWithBoard locks manual clicks during AI Game self-play', () => {
  const base = {
    isAnimatingMove: false,
    gameOver: false,
    gameMode: 'single' as const,
    aiSelfPlay: false,
    currentTurn: 'w' as const,
    playerColor: 'w' as const,
    scriptedGameActive: false,
    aiPending: false
  };

  assert.equal(canHumanInteractWithBoard(base), true);
  assert.equal(canHumanInteractWithBoard({ ...base, aiSelfPlay: true }), false);
  assert.equal(canHumanInteractWithBoard({ ...base, gameOver: true }), false);
  assert.equal(canHumanInteractWithBoard({ ...base, currentTurn: 'b', aiPending: true }), false);
});

test('getAiMoveScheduleDelayMs spaces out AI vs AI moves cleanly', () => {
  assert.ok(getAiMoveScheduleDelayMs(true) >= getAiMoveScheduleDelayMs(false));
  assert.ok(getAiMoveScheduleDelayMs(true) >= 300);
});
