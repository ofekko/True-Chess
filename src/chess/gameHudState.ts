export type PieceType = 'pawn' | 'knight' | 'bishop' | 'rook' | 'queen' | 'king';
export type PieceColor = 'w' | 'b';

export interface BoardPieceLike {
  type: PieceType | string;
  color: PieceColor | string;
}

export interface MaterialSummary {
  whiteMaterial: number;
  blackMaterial: number;
  whiteMinusBlack: number;
  advantageColor: 'w' | 'b' | 'even';
  advantagePoints: number;
}

export interface MoveHistoryRevertEntry {
  move?: {
    color?: PieceColor | string;
  };
}

export interface RevertDecisionContext {
  moveHistory: readonly MoveHistoryRevertEntry[];
  playerColor: PieceColor | 'spectator';
  currentTurn: PieceColor;
  aiSelfPlay: boolean;
}

export const PIECE_MATERIAL_VALUES: Record<string, number> = {
  pawn: 1,
  knight: 3,
  bishop: 3,
  rook: 5,
  queen: 9,
  king: 0
};

/**
 * Computes live material totals and net advantage from the 8x8 board state.
 * Computing directly from the board guarantees accuracy across promotions and custom setups.
 */
export function computeMaterialSummary(
  boardState: readonly (readonly (BoardPieceLike | null | undefined)[])[]
): MaterialSummary {
  let whiteMaterial = 0;
  let blackMaterial = 0;

  for (let r = 0; r < boardState.length; r++) {
    const row = boardState[r];
    if (!row) continue;
    for (let c = 0; c < row.length; c++) {
      const piece = row[c];
      if (!piece) continue;
      const val = PIECE_MATERIAL_VALUES[piece.type] ?? 0;
      if (piece.color === 'w') {
        whiteMaterial += val;
      } else if (piece.color === 'b') {
        blackMaterial += val;
      }
    }
  }

  const whiteMinusBlack = whiteMaterial - blackMaterial;
  const advantageColor: 'w' | 'b' | 'even' =
    whiteMinusBlack > 0 ? 'w' : whiteMinusBlack < 0 ? 'b' : 'even';

  return {
    whiteMaterial,
    blackMaterial,
    whiteMinusBlack,
    advantageColor,
    advantagePoints: Math.abs(whiteMinusBlack)
  };
}

/**
 * Formats material advantage cleanly for display next to the Captured counter.
 */
export function formatMaterialAdvantageText(summary: MaterialSummary): string {
  if (summary.advantageColor === 'w') {
    return `Material: White +${summary.advantagePoints}`;
  }
  if (summary.advantageColor === 'b') {
    return `Material: Black +${summary.advantagePoints}`;
  }
  return 'Material: Even';
}

/**
 * Formats elapsed game time in seconds as MM:SS (or H:MM:SS for >= 1 hour).
 */
export function formatGameDuration(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(totalSeconds) ? totalSeconds : 0));
  const hours = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  const mm = String(mins).padStart(2, '0');
  const ss = String(secs).padStart(2, '0');
  if (hours > 0) {
    return `${hours}:${mm}:${ss}`;
  }
  return `${mm}:${ss}`;
}

/**
 * Determines how many half-moves (plies) "Revert to previous move" should pop:
 * - In AI-vs-AI self-play: pop 1 half-move (caller pauses self-play so user can inspect/resume).
 * - In single-player vs Stockfish: if it's currently the player's turn after an AI reply,
 *   pop 2 half-moves (AI reply + player's last move) so the player returns to their own turn.
 * - Otherwise (e.g., player just moved before AI finished): pop 1 half-move.
 */
export function computeRevertPopCount(ctx: RevertDecisionContext): number {
  const len = ctx.moveHistory.length;
  if (len === 0) return 0;
  if (ctx.aiSelfPlay) return 1;

  const lastMoveColor = ctx.moveHistory[len - 1]?.move?.color;
  if (
    (ctx.playerColor === 'w' || ctx.playerColor === 'b') &&
    ctx.currentTurn === ctx.playerColor &&
    len >= 2 &&
    lastMoveColor &&
    lastMoveColor !== ctx.playerColor
  ) {
    return 2;
  }

  return 1;
}
