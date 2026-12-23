import type { PieceColor, PieceType } from './stockfishProtocol';

export const CAPTURED_SORT_ORDER: Record<PieceType, number> = {
  queen: 0,
  rook: 1,
  bishop: 2,
  knight: 3,
  pawn: 4,
  king: 5,
};

export const PIECE_MATERIAL_VALUES: Record<PieceType, number> = {
  pawn: 1,
  knight: 3,
  bishop: 3,
  rook: 5,
  queen: 9,
  king: 0,
};

export interface CapturedMoveEntry {
  completed?: boolean;
  move?: {
    color?: PieceColor;
    capture?: boolean;
    capturedPiece?: {
      type?: PieceType;
      color?: PieceColor;
    } | null;
  } | null;
}

export interface DerivedCapturedState {
  byWhite: PieceType[];
  byBlack: PieceType[];
  materialDiff: number;
}

function isValidPieceType(t: unknown): t is PieceType {
  return t === 'pawn' || t === 'knight' || t === 'bishop' || t === 'rook' || t === 'queen' || t === 'king';
}

function sortCaptured(list: PieceType[]): PieceType[] {
  return list.sort((a, b) => CAPTURED_SORT_ORDER[a] - CAPTURED_SORT_ORDER[b]);
}

/**
 * Derives captured piece lists (sorted q, r, b, n, p) and White-minus-Black material diff
 * strictly from completed moveHistory entries' actual capturedPiece.type.
 * Handles promotions, promotion-captures, undo, revert, reset, notation load, and online sync.
 */
export function deriveCaptured(
  moveHistory: ReadonlyArray<CapturedMoveEntry> | null | undefined
): DerivedCapturedState {
  const byWhite: PieceType[] = [];
  const byBlack: PieceType[] = [];
  let whiteCapturedValue = 0;
  let blackCapturedValue = 0;

  if (Array.isArray(moveHistory)) {
    for (const entry of moveHistory) {
      if (!entry || entry.completed === false) continue;
      const mv = entry.move;
      if (!mv || !mv.capture || !mv.capturedPiece) continue;
      const victimType = mv.capturedPiece.type;
      if (!isValidPieceType(victimType)) continue;

      if (mv.color === 'w') {
        byWhite.push(victimType);
        whiteCapturedValue += PIECE_MATERIAL_VALUES[victimType];
      } else if (mv.color === 'b') {
        byBlack.push(victimType);
        blackCapturedValue += PIECE_MATERIAL_VALUES[victimType];
      }
    }
  }

  sortCaptured(byWhite);
  sortCaptured(byBlack);

  return {
    byWhite,
    byBlack,
    materialDiff: whiteCapturedValue - blackCapturedValue,
  };
}
