export type ChessColor = 'w' | 'b';

export interface BoardCellForStalemate {
  type: string;
  color: ChessColor | string;
}

export interface StalemateBoardSummary {
  totalPieces: number;
  isTwoKingsOnly: boolean;
  isInsufficientMaterial: boolean;
  whiteMaterial: number;
  blackMaterial: number;
}

export interface StalemateOfferContext {
  aiSelfPlay: boolean;
  turnColor: ChessColor;
  moveHistoryLength: number;
  halfmoveClock: number;
  evalCp?: number;
  mateIn?: number;
  boardSummary: StalemateBoardSummary;
  lastDeclinedHalfmove: number;
}

export interface StalemateOfferDecision {
  offer: boolean;
  reason?: string;
}

export interface StalemateResponseContext {
  responderColor: ChessColor;
  evalCp?: number;
  mateIn?: number;
  boardSummary: StalemateBoardSummary;
  responderMaterialLead: number;
}

export interface StalemateResponseDecision {
  accept: boolean;
  reason: string;
}

const MAT_VAL: Record<string, number> = {
  pawn: 1,
  knight: 3,
  bishop: 3,
  rook: 5,
  queen: 9,
  king: 0
};

/**
 * Inspects the live 8x8 board for two-kings-only and standard FIDE insufficient-material endgames.
 */
export function analyzeBoardMaterialForStalemate(
  boardState: readonly (readonly (BoardCellForStalemate | null | undefined)[])[]
): StalemateBoardSummary {
  let totalPieces = 0;
  let whiteMaterial = 0;
  let blackMaterial = 0;
  const whiteNonKing: Array<{ type: string; sqColor: number }> = [];
  const blackNonKing: Array<{ type: string; sqColor: number }> = [];

  for (let r = 0; r < boardState.length; r++) {
    const row = boardState[r];
    if (!row) continue;
    for (let c = 0; c < row.length; c++) {
      const piece = row[c];
      if (!piece) continue;
      totalPieces += 1;
      const val = MAT_VAL[piece.type] ?? 0;
      if (piece.color === 'w') {
        whiteMaterial += val;
        if (piece.type !== 'king') {
          whiteNonKing.push({ type: piece.type, sqColor: (r + c) % 2 });
        }
      } else if (piece.color === 'b') {
        blackMaterial += val;
        if (piece.type !== 'king') {
          blackNonKing.push({ type: piece.type, sqColor: (r + c) % 2 });
        }
      }
    }
  }

  const isTwoKingsOnly =
    totalPieces === 2 && whiteNonKing.length === 0 && blackNonKing.length === 0;

  let isInsufficientMaterial = isTwoKingsOnly;
  if (!isInsufficientMaterial) {
    const wSingleMinor =
      whiteNonKing.length === 1 &&
      (whiteNonKing[0].type === 'bishop' || whiteNonKing[0].type === 'knight');
    const bSingleMinor =
      blackNonKing.length === 1 &&
      (blackNonKing[0].type === 'bishop' || blackNonKing[0].type === 'knight');

    if (
      (wSingleMinor && blackNonKing.length === 0) ||
      (bSingleMinor && whiteNonKing.length === 0)
    ) {
      isInsufficientMaterial = true;
    } else if (
      whiteNonKing.length === 1 &&
      blackNonKing.length === 1 &&
      whiteNonKing[0].type === 'bishop' &&
      blackNonKing[0].type === 'bishop' &&
      whiteNonKing[0].sqColor === blackNonKing[0].sqColor
    ) {
      isInsufficientMaterial = true;
    }
  }

  return {
    totalPieces,
    isTwoKingsOnly,
    isInsufficientMaterial,
    whiteMaterial,
    blackMaterial
  };
}

/**
 * Decides whether the AI that just evaluated the position in an AI-vs-AI game
 * should offer a stalemate to the opposing AI.
 */
export function shouldAiOfferStalemate(ctx: StalemateOfferContext): StalemateOfferDecision {
  if (!ctx.aiSelfPlay) {
    return { offer: false };
  }

  if (ctx.mateIn !== undefined) {
    return { offer: false };
  }

  if (ctx.boardSummary.isTwoKingsOnly) {
    return { offer: true, reason: 'only 2 kings remain' };
  }

  if (ctx.boardSummary.isInsufficientMaterial && ctx.moveHistoryLength >= 1) {
    return { offer: true, reason: 'insufficient mating material' };
  }

  const pliesSinceDecline =
    ctx.lastDeclinedHalfmove >= 0 ? ctx.moveHistoryLength - ctx.lastDeclinedHalfmove : Infinity;
  if (pliesSinceDecline < 6) {
    return { offer: false };
  }

  if (
    ctx.moveHistoryLength >= 24 &&
    ctx.halfmoveClock >= 12 &&
    ctx.evalCp !== undefined &&
    ctx.evalCp >= -55 &&
    ctx.evalCp <= 20
  ) {
    return { offer: true, reason: 'locked equal position' };
  }

  if (
    ctx.moveHistoryLength >= 40 &&
    ctx.evalCp !== undefined &&
    Math.abs(ctx.evalCp) <= 25
  ) {
    return { offer: true, reason: 'balanced endgame' };
  }

  return { offer: false };
}

/**
 * Evaluates the opposing AI's response to a pending stalemate offer.
 * If the responding AI is confident in an advantage or sees mate, it disagrees and plays on;
 * otherwise (including 2-king / insufficient material or dead-even evals), it accepts.
 */
export function evaluateAiStalemateResponse(
  ctx: StalemateResponseContext
): StalemateResponseDecision {
  if (ctx.boardSummary.isTwoKingsOnly) {
    return { accept: true, reason: 'only 2 kings remain' };
  }

  if (ctx.boardSummary.isInsufficientMaterial) {
    return { accept: true, reason: 'insufficient mating material' };
  }

  if (ctx.mateIn !== undefined && ctx.mateIn > 0) {
    return { accept: false, reason: `sees mate in ${ctx.mateIn}` };
  }

  if (ctx.evalCp !== undefined && ctx.evalCp >= 45) {
    const pawns = (ctx.evalCp / 100).toFixed(2);
    return { accept: false, reason: `confident (+${pawns})` };
  }

  if (ctx.responderMaterialLead >= 2 && (ctx.evalCp === undefined || ctx.evalCp > -20)) {
    return { accept: false, reason: `material advantage (+${ctx.responderMaterialLead})` };
  }

  if (ctx.evalCp !== undefined && ctx.evalCp <= 35) {
    return { accept: true, reason: 'agrees position is drawn' };
  }

  if (ctx.responderMaterialLead > 0) {
    return { accept: false, reason: 'playing on for a win' };
  }

  return { accept: true, reason: 'agrees to stalemate' };
}
