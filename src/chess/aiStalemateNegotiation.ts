import type { DifficultyId } from './stockfishProtocol';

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
  isRepetitionShuffle?: boolean;
  /** Level of the AI making this judgement (its own colour's level). Defaults to 'club'. */
  difficulty?: DifficultyId;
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
  /** Level of the responding AI (its own colour's level). Defaults to 'club'. */
  difficulty?: DifficultyId;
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
 * Draw thresholds (centipawns / plies). Stockfish evals are from the side to move.
 * 30 cp (0.3 pawn) sits below the usual "slightly better" band (~+0.5), so an AI only
 * treats a position as drawn when its own engine sees essentially no advantage either way.
 */
export const DRAW_EVAL_BAND_CP = 30;
/**
 * Each AI judges with its own level's search, so the band follows the level: a weaker (shallower,
 * Elo-limited) search is a coarser judge and tolerates a slightly wider band, while the grandmaster
 * level trusts only a tighter one. Club keeps the 30 cp default.
 */
export const DRAW_EVAL_BAND_BY_LEVEL_CP: Record<DifficultyId, number> = {
  novice: 40,
  club: DRAW_EVAL_BAND_CP,
  master: 30,
  grandmaster: 25
};

export function drawEvalBandCp(level?: DifficultyId): number {
  return (level && DRAW_EVAL_BAND_BY_LEVEL_CP[level]) || DRAW_EVAL_BAND_CP;
}
export const DRAW_DEAD_MATERIAL_MAX_TOTAL = 12; // both sides combined, e.g. R+P vs R
export const DRAW_DEAD_MATERIAL_MAX_DIFF = 1;
export const DRAW_DEAD_MIN_HALFMOVES = 10; // 5 full moves without a capture or pawn move
export const DRAW_NO_PROGRESS_HALFMOVES = 30; // 15 full moves without a capture or pawn move
export const DRAW_NO_PROGRESS_MAX_MATERIAL_DIFF = 2;
export const DRAW_SHUFFLE_PLIES = 8;
export const DRAW_SHUFFLE_MIN_HISTORY = 30;
export const DRAW_DECLINE_COOLDOWN_PLIES = 20;

export interface ShuffleMove {
  fromR: number;
  fromC: number;
  toR: number;
  toC: number;
  capture?: boolean;
  pieceType?: string;
}

/**
 * True when the last the given number of plies are a quiet back-and-forth shuffle: no captures or pawn moves,
 * and every ply undoes the same side's move two plies earlier (a repetition-like loop).
 */
export function isRepetitionShuffle(
  moves: readonly ShuffleMove[],
  plies: number = DRAW_SHUFFLE_PLIES
): boolean {
  if (moves.length < plies) return false;
  const tail = moves.slice(moves.length - plies);
  for (const m of tail) {
    if (!m || m.capture || m.pieceType === 'pawn') return false;
  }
  for (let i = 2; i < tail.length; i++) {
    const cur = tail[i];
    const prev = tail[i - 2];
    if (
      cur.fromR !== prev.toR ||
      cur.fromC !== prev.toC ||
      cur.toR !== prev.fromR ||
      cur.toC !== prev.fromC
    ) {
      return false;
    }
  }
  return true;
}

/**
 * Decides whether the AI that just evaluated the position in an AI-vs-AI game should offer a draw.
 * Offers are rare: certain dead draws, or an eval within +-its level's draw band (drawEvalBandCp) together with concrete
 * evidence of a dead position (level low material with no progress, a long no-progress run, or a
 * repetition-like shuffle). There is no randomness.
 */
export function shouldAiOfferStalemate(ctx: StalemateOfferContext): StalemateOfferDecision {
  if (!ctx.aiSelfPlay) {
    return { offer: false };
  }

  if (ctx.mateIn !== undefined) {
    return { offer: false };
  }

  const evalNearZero = ctx.evalCp !== undefined && Math.abs(ctx.evalCp) <= drawEvalBandCp(ctx.difficulty);

  if (ctx.boardSummary.isInsufficientMaterial && ctx.moveHistoryLength >= 1) {
    if (ctx.evalCp === undefined || evalNearZero) {
      return {
        offer: true,
        reason: ctx.boardSummary.isTwoKingsOnly ? 'only 2 kings remain' : 'insufficient mating material'
      };
    }
    return { offer: false };
  }

  if (!evalNearZero) {
    return { offer: false };
  }

  const pliesSinceDecline =
    ctx.lastDeclinedHalfmove >= 0 ? ctx.moveHistoryLength - ctx.lastDeclinedHalfmove : Infinity;
  if (pliesSinceDecline < DRAW_DECLINE_COOLDOWN_PLIES) {
    return { offer: false };
  }

  const { whiteMaterial, blackMaterial } = ctx.boardSummary;
  const materialDiff = Math.abs(whiteMaterial - blackMaterial);
  const totalMaterial = whiteMaterial + blackMaterial;

  if (
    totalMaterial <= DRAW_DEAD_MATERIAL_MAX_TOTAL &&
    materialDiff <= DRAW_DEAD_MATERIAL_MAX_DIFF &&
    ctx.halfmoveClock >= DRAW_DEAD_MIN_HALFMOVES
  ) {
    return { offer: true, reason: 'level low-material endgame' };
  }

  if (
    ctx.halfmoveClock >= DRAW_NO_PROGRESS_HALFMOVES &&
    materialDiff <= DRAW_NO_PROGRESS_MAX_MATERIAL_DIFF
  ) {
    return { offer: true, reason: 'no progress for a long time' };
  }

  if (
    ctx.isRepetitionShuffle &&
    ctx.moveHistoryLength >= DRAW_SHUFFLE_MIN_HISTORY &&
    materialDiff <= DRAW_NO_PROGRESS_MAX_MATERIAL_DIFF
  ) {
    return { offer: true, reason: 'repeating moves' };
  }

  return { offer: false };
}

/**
 * Evaluates the opposing AI's response to a pending draw offer, judging independently from its own
 * side (evalCp is from the responder's perspective, as it is the side to move).
 * It accepts only a certain dead draw (insufficient material), or when its own engine does not see
 * itself better than its level's draw band (drawEvalBandCp) and it has no material edge. It refuses when it sees mate,
 * is better, is up material, or cannot judge (no eval).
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
    return { accept: false, reason: "sees mate in " + ctx.mateIn };
  }

  if (ctx.evalCp === undefined) {
    return { accept: false, reason: 'cannot judge the position' };
  }

  if (ctx.evalCp > drawEvalBandCp(ctx.difficulty)) {
    const pawns = (ctx.evalCp / 100).toFixed(2);
    return { accept: false, reason: "confident (+" + pawns + ")" };
  }

  if (ctx.responderMaterialLead >= 2) {
    return { accept: false, reason: "material advantage (+" + ctx.responderMaterialLead + ")" };
  }

  return { accept: true, reason: 'agrees position is drawn' };
}
