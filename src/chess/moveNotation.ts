export interface SanCoordinate {
  r: number;
  c: number;
}

export interface SanFormatInput {
  pieceType: string;
  fromR: number;
  fromC: number;
  toR: number;
  toC: number;
  capture?: boolean;
  isCastling?: boolean;
  promotion?: string | null;
  inCheck?: boolean;
  isCheckmate?: boolean;
  /** Other legal starting coordinates of pieces of the same type & color that could legally move to (toR, toC). */
  disambiguationCandidates?: readonly SanCoordinate[];
}

export interface CompletedMoveEntry {
  completed?: boolean;
  move?: {
    color?: string;
    san?: string;
  };
}

export interface MoveLogRow {
  moveNumber: number;
  white: string | null;
  black: string | null;
  latestSide: 'w' | 'b' | null;
}

const FILES = 'abcdefgh';

const PIECE_SAN_LETTER: Record<string, string> = {
  pawn: '',
  knight: 'N',
  bishop: 'B',
  rook: 'R',
  queen: 'Q',
  king: 'K',
};

export function toAlgebraicSquare(r: number, c: number): string {
  const file = FILES[c] ?? '?';
  const rank = 8 - r;
  return `${file}${rank}`;
}

/**
 * Formats a chess half-move into FIDE Standard Algebraic Notation (SAN).
 */
export function formatStandardAlgebraicNotation(input: SanFormatInput): string {
  const suffix = input.isCheckmate ? '#' : input.inCheck ? '+' : '';

  if (input.isCastling || (input.pieceType === 'king' && input.fromR === input.toR && Math.abs(input.toC - input.fromC) === 2)) {
    const castleStr = input.toC > input.fromC ? 'O-O' : 'O-O-O';
    return `${castleStr}${suffix}`;
  }

  const dest = toAlgebraicSquare(input.toR, input.toC);

  if (input.pieceType === 'pawn') {
    const originFile = FILES[input.fromC] ?? '';
    const capturePrefix = input.capture ? `${originFile}x` : '';
    const isPromotionRank = input.toR === 0 || input.toR === 7;
    let promoSuffix = '';
    if (isPromotionRank || input.promotion) {
      const promoKey = (input.promotion || 'queen').toLowerCase();
      const promoLetter = PIECE_SAN_LETTER[promoKey] || 'Q';
      promoSuffix = `=${promoLetter}`;
    }
    return `${capturePrefix}${dest}${promoSuffix}${suffix}`;
  }

  const pieceLetter = PIECE_SAN_LETTER[input.pieceType] ?? '';
  let disambig = '';
  const candidates = input.disambiguationCandidates ?? [];
  if (input.pieceType !== 'king' && candidates.length > 0) {
    const sameFile = candidates.some((cand) => cand.c === input.fromC);
    const sameRank = candidates.some((cand) => cand.r === input.fromR);
    if (!sameFile) {
      disambig = FILES[input.fromC] ?? '';
    } else if (!sameRank) {
      disambig = String(8 - input.fromR);
    } else {
      disambig = toAlgebraicSquare(input.fromR, input.fromC);
    }
  }

  const captureMark = input.capture ? 'x' : '';
  return `${pieceLetter}${disambig}${captureMark}${dest}${suffix}`;
}

/**
 * Groups completed moves into paired 1. White Black rows in chronological order.
 * Any unfinished move (completed === false) is excluded until its move completes.
 */
export function buildMoveLogRows(entries: readonly CompletedMoveEntry[]): MoveLogRow[] {
  const completedSans: Array<{ color: 'w' | 'b'; san: string }> = [];
  for (const entry of entries) {
    if (entry.completed === false) continue;
    const san = entry.move?.san?.trim();
    if (!san) continue;
    const color = entry.move?.color === 'b' ? 'b' : 'w';
    completedSans.push({ color, san });
  }

  const rows: MoveLogRow[] = [];
  for (let i = 0; i < completedSans.length; i++) {
    const item = completedSans[i];
    const isLast = i === completedSans.length - 1;
    if (item.color === 'w') {
      rows.push({
        moveNumber: rows.length + 1,
        white: item.san,
        black: null,
        latestSide: isLast ? 'w' : null,
      });
    } else {
      const prevRow = rows[rows.length - 1];
      if (prevRow && prevRow.black === null) {
        prevRow.black = item.san;
        if (isLast) prevRow.latestSide = 'b';
      } else {
        rows.push({
          moveNumber: rows.length + 1,
          white: '…',
          black: item.san,
          latestSide: isLast ? 'b' : null,
        });
      }
    }
  }
  return rows;
}
