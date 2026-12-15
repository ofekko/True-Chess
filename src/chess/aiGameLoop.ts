export type ChessColor = 'w' | 'b';

export interface AiScheduleContext {
  gameOver: boolean;
  isAnimatingMove: boolean;
  aiThinking: boolean;
  preMoveHighlightActive: boolean;
  scriptedGameActive: boolean;
  gameMode: 'single' | 'multi';
  aiAutoPlay: boolean;
  aiSelfPlay: boolean;
  currentTurn: ChessColor;
  playerColor: ChessColor | 'spectator';
}

export interface BoardInteractionContext {
  isAnimatingMove: boolean;
  gameOver: boolean;
  gameMode: 'single' | 'multi';
  aiSelfPlay: boolean;
  currentTurn: ChessColor;
  playerColor: ChessColor | 'spectator';
  scriptedGameActive: boolean;
  aiPending: boolean;
}

/**
 * Determines whether the Stockfish AI should automatically play the current turn.
 * Supports both Player-vs-AI (plays the side opposite playerColor) and AI-vs-AI self-play.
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
 */
export function canHumanInteractWithBoard(ctx: BoardInteractionContext): boolean {
  if (ctx.isAnimatingMove || ctx.gameOver) {
    return false;
  }
  if (ctx.aiSelfPlay) {
    return false;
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
