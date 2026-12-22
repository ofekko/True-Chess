export type ChessColor = 'w' | 'b';
export type GameMode = 'single' | 'local' | 'multi';

export interface AiScheduleContext {
  gameOver: boolean;
  isAnimatingMove: boolean;
  aiThinking: boolean;
  preMoveHighlightActive: boolean;
  scriptedGameActive: boolean;
  gameMode: GameMode;
  aiAutoPlay: boolean;
  aiSelfPlay: boolean;
  currentTurn: ChessColor;
  playerColor: ChessColor | 'spectator';
}

export interface BoardInteractionContext {
  isAnimatingMove: boolean;
  gameOver: boolean;
  gameMode: GameMode;
  aiSelfPlay: boolean;
  currentTurn: ChessColor;
  playerColor: ChessColor | 'spectator';
  scriptedGameActive: boolean;
  aiPending: boolean;
}

/**
 * Determines whether the Stockfish AI should automatically play the current turn.
 * AI is strictly disabled in both Local Pass & Play ('local') and Online Multiplayer ('multi').
 */
export function shouldAutoScheduleAiMove(ctx: AiScheduleContext): boolean {
  if (
    ctx.gameOver ||
    ctx.isAnimatingMove ||
    ctx.aiThinking ||
    ctx.preMoveHighlightActive ||
    ctx.scriptedGameActive ||
    ctx.gameMode !== 'single'
  ) {
    return false;
  }
  if (ctx.aiSelfPlay) {
    return true;
  }
  if (!ctx.aiAutoPlay) {
    return false;
  }
  const aiColor: ChessColor = ctx.playerColor === 'w' ? 'b' : 'w';
  return ctx.currentTurn === aiColor;
}

/**
 * Determines the inter-move delay (ms) before the next Stockfish search begins.
 * AI-vs-AI games use a slightly longer beat so each move and capture reads cleanly.
 */
export function getAiMoveScheduleDelayMs(aiSelfPlay: boolean): number {
  return aiSelfPlay ? 360 : 260;
}

/**
 * Determines whether manual pointer clicks on board squares/pieces are allowed.
 * - In 'local' (Pass & Play), both White and Black turns are controlled locally.
 * - In 'multi' (Online Private Rooms), only the player holding the active turn may move.
 */
export function canHumanInteractWithBoard(ctx: BoardInteractionContext): boolean {
  if (ctx.isAnimatingMove || ctx.gameOver) {
    return false;
  }
  if (ctx.aiSelfPlay) {
    return false;
  }
  if (ctx.gameMode === 'local') {
    return true;
  }
  if (ctx.gameMode === 'multi' && ctx.currentTurn !== ctx.playerColor) {
    return false;
  }
  if (
    !ctx.scriptedGameActive &&
    ctx.gameMode === 'single' &&
    ctx.currentTurn !== ctx.playerColor &&
    ctx.aiPending
  ) {
    return false;
  }
  return true;
}
