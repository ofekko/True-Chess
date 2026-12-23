export type PieceType = 'pawn' | 'rook' | 'knight' | 'bishop' | 'queen' | 'king';
export type PieceColor = 'w' | 'b';

export interface BoardCell {
  type: PieceType;
  color: PieceColor;
  hasMoved?: boolean;
}

export interface MoveHistoryEntry {
  move?: {
    pieceType?: PieceType;
    capture?: boolean;
  };
}

export type DifficultyId = 'novice' | 'club' | 'master' | 'grandmaster';

export interface DifficultyPreset {
  id: DifficultyId;
  label: string;
  skillLevel: number;
  limitStrength: boolean;
  elo: number;
  movetimeMs: number;
  maxDepth?: number;
}

export const DIFFICULTY_PRESETS: Record<DifficultyId, DifficultyPreset> = {
  novice: {
    id: 'novice',
    label: 'Novice',
    skillLevel: 1,
    limitStrength: true,
    elo: 1320,
    movetimeMs: 220,
    maxDepth: 5,
  },
  club: {
    id: 'club',
    label: 'Club',
    skillLevel: 6,
    limitStrength: true,
    elo: 1600,
    movetimeMs: 420,
    maxDepth: 9,
  },
  master: {
    id: 'master',
    label: 'Master',
    skillLevel: 14,
    limitStrength: true,
    elo: 2250,
    movetimeMs: 700,
    maxDepth: 13,
  },
  grandmaster: {
    id: 'grandmaster',
    label: 'Grandmaster',
    skillLevel: 20,
    limitStrength: false,
    elo: 3190,
    movetimeMs: 1000,
  },
};

export const DEFAULT_DIFFICULTY: DifficultyId = 'club';

export function normalizeDifficultyId(value: string | null | undefined): DifficultyId {
  if (value && Object.prototype.hasOwnProperty.call(DIFFICULTY_PRESETS, value)) {
    return value as DifficultyId;
  }
  return DEFAULT_DIFFICULTY;
}

const PIECE_TO_FEN_CHAR: Record<PieceType, string> = {
  pawn: 'p',
  rook: 'r',
  knight: 'n',
  bishop: 'b',
  queen: 'q',
  king: 'k',
};

const PROMO_CHAR_TO_TYPE: Record<string, Exclude<PieceType, 'pawn' | 'king'>> = {
  q: 'queen',
  r: 'rook',
  b: 'bishop',
  n: 'knight',
};

const TYPE_TO_PROMO_CHAR: Record<string, string> = {
  queen: 'q',
  rook: 'r',
  bishop: 'b',
  knight: 'n',
};

export interface ParsedUciMove {
  fromR: number;
  fromC: number;
  toR: number;
  toC: number;
  promotion?: Exclude<PieceType, 'pawn' | 'king'>;
}

export function computeHalfmoveClock(moveHistory: MoveHistoryEntry[]): number {
  let halfmoves = 0;
  for (let i = moveHistory.length - 1; i >= 0; i--) {
    const mv = moveHistory[i]?.move;
    if (!mv || mv.pieceType === 'pawn' || mv.capture) {
      break;
    }
    halfmoves += 1;
  }
  return halfmoves;
}

export function boardToFen(
  boardState: ReadonlyArray<ReadonlyArray<BoardCell | null>>,
  currentTurn: PieceColor,
  halfmoveClock = 0,
  fullmoveNumber = 1
): string {
  const ranks: string[] = [];

  for (let r = 0; r < 8; r++) {
    let emptyCount = 0;
    let rankStr = '';
    const row = boardState[r] || [];

    for (let c = 0; c < 8; c++) {
      const cell = row[c] || null;
      if (!cell) {
        emptyCount += 1;
      } else {
        if (emptyCount > 0) {
          rankStr += String(emptyCount);
          emptyCount = 0;
        }
        const ch = PIECE_TO_FEN_CHAR[cell.type] || 'p';
        rankStr += cell.color === 'w' ? ch.toUpperCase() : ch;
      }
    }

    if (emptyCount > 0) {
      rankStr += String(emptyCount);
    }
    ranks.push(rankStr);
  }

  let castling = '';
  const wKing = boardState[7]?.[4];
  if (wKing && wKing.type === 'king' && wKing.color === 'w' && !wKing.hasMoved) {
    const wKRook = boardState[7]?.[7];
    if (wKRook && wKRook.type === 'rook' && wKRook.color === 'w' && !wKRook.hasMoved) {
      castling += 'K';
    }
    const wQRook = boardState[7]?.[0];
    if (wQRook && wQRook.type === 'rook' && wQRook.color === 'w' && !wQRook.hasMoved) {
      castling += 'Q';
    }
  }

  const bKing = boardState[0]?.[4];
  if (bKing && bKing.type === 'king' && bKing.color === 'b' && !bKing.hasMoved) {
    const bKRook = boardState[0]?.[7];
    if (bKRook && bKRook.type === 'rook' && bKRook.color === 'b' && !bKRook.hasMoved) {
      castling += 'k';
    }
    const bQRook = boardState[0]?.[0];
    if (bQRook && bQRook.type === 'rook' && bQRook.color === 'b' && !bQRook.hasMoved) {
      castling += 'q';
    }
  }

  const castlingField = castling || '-';
  const activeColor = currentTurn === 'b' ? 'b' : 'w';
  // The 3D board move rules do not implement en passant captures, so keep '-' to avoid illegal replies.
  const enPassantField = '-';
  const safeHalfmove = Math.max(0, Math.floor(halfmoveClock));
  const safeFullmove = Math.max(1, Math.floor(fullmoveNumber));

  return `${ranks.join('/')} ${activeColor} ${castlingField} ${enPassantField} ${safeHalfmove} ${safeFullmove}`;
}

export function parseUciMove(uci: string | null | undefined): ParsedUciMove | null {
  if (!uci || typeof uci !== 'string') return null;
  const trimmed = uci.trim().toLowerCase();
  if (trimmed === '(none)' || trimmed === '0000') return null;

  const match = /^([a-h])([1-8])([a-h])([1-8])([qrbn])?$/.exec(trimmed);
  if (!match) return null;

  const fromC = match[1].charCodeAt(0) - 97;
  const fromR = 8 - Number(match[2]);
  const toC = match[3].charCodeAt(0) - 97;
  const toR = 8 - Number(match[4]);
  const promoChar = match[5];

  const parsed: ParsedUciMove = { fromR, fromC, toR, toC };
  if (promoChar && PROMO_CHAR_TO_TYPE[promoChar]) {
    parsed.promotion = PROMO_CHAR_TO_TYPE[promoChar];
  }
  return parsed;
}

export function toUciMove(
  fromR: number,
  fromC: number,
  toR: number,
  toC: number,
  promotion?: string
): string {
  const fFile = String.fromCharCode(97 + fromC);
  const fRank = String(8 - fromR);
  const tFile = String.fromCharCode(97 + toC);
  const tRank = String(8 - toR);
  const promo = promotion && TYPE_TO_PROMO_CHAR[promotion] ? TYPE_TO_PROMO_CHAR[promotion] : '';
  return `${fFile}${fRank}${tFile}${tRank}${promo}`;
}

export function buildSearchCommands(fen: string, difficultyId: DifficultyId): string[] {
  const preset = DIFFICULTY_PRESETS[normalizeDifficultyId(difficultyId)];
  const cmds: string[] = [
    `setoption name Skill Level value ${preset.skillLevel}`,
    `setoption name UCI_LimitStrength value ${preset.limitStrength ? 'true' : 'false'}`,
  ];
  if (preset.limitStrength) {
    cmds.push(`setoption name UCI_Elo value ${preset.elo}`);
  }
  cmds.push(`position fen ${fen}`);
  if (typeof preset.maxDepth === 'number') {
    cmds.push(`go depth ${preset.maxDepth} movetime ${preset.movetimeMs}`);
  } else {
    cmds.push(`go movetime ${preset.movetimeMs}`);
  }
  return cmds;
}

export type EvalSource = 'ai-move' | 'analysis' | 'ai-hint';

export interface EvalSample {
  ply: number;
  fen: string;
  whiteCp: number | null;
  mate: number | null;
  depth: number;
  bound: boolean;
  source: EvalSource;
}

export interface ParsedInfoScore {
  depth?: number;
  cp?: number;
  mate?: number;
  bound: boolean;
  multipv: number;
}

export function fenPositionKey(fen: string | null | undefined): string {
  if (!fen || typeof fen !== 'string') return '';
  const parts = fen.trim().split(/\s+/);
  return parts.slice(0, 4).join(' ');
}

export function parseInfoScore(line: string): ParsedInfoScore | null {
  if (!line || typeof line !== 'string') return null;
  if (!/^info\b/.test(line)) return null;
  if (!/\bscore\s+(?:cp|mate)\s+-?\d+/.test(line)) return null;

  const depthMatch = /\bdepth\s+(\d+)/.exec(line);
  const multipvMatch = /\bmultipv\s+(\d+)/.exec(line);
  const cpMatch = /\bscore\s+cp\s+(-?\d+)/.exec(line);
  const mateMatch = /\bscore\s+mate\s+(-?\d+)/.exec(line);
  const bound = /\b(lowerbound|upperbound)\b/.test(line);

  const result: ParsedInfoScore = {
    bound,
    multipv: multipvMatch ? Number(multipvMatch[1]) : 1,
  };
  if (depthMatch) {
    result.depth = Number(depthMatch[1]);
  }
  if (mateMatch) {
    result.mate = Number(mateMatch[1]);
  } else if (cpMatch) {
    result.cp = Number(cpMatch[1]);
  } else {
    return null;
  }
  return result;
}

export function toWhitePerspective(value: number, stm: PieceColor): number {
  const flipped = stm === 'w' ? value : -value;
  return Object.is(flipped, -0) ? 0 : flipped;
}

export function evalToWhiteShare(
  sample: { whiteCp: number | null; mate: number | null } | null | undefined,
  stm?: PieceColor
): number {
  if (!sample) return 50;
  if (typeof sample.mate === 'number') {
    if (sample.mate > 0) return 96;
    if (sample.mate < 0) return 4;
    // mate === 0 means side to move is mated (the other side won)
    return stm === 'b' ? 96 : 4;
  }
  if (typeof sample.whiteCp === 'number' && Number.isFinite(sample.whiteCp)) {
    const share = 50 + 50 * Math.tanh(sample.whiteCp / 400);
    return Math.max(4, Math.min(96, share));
  }
  return 50;
}

export function formatEval(
  sample: { whiteCp: number | null; mate: number | null } | null | undefined
): string {
  if (!sample) return '—';
  if (typeof sample.mate === 'number' && Number.isFinite(sample.mate)) {
    if (sample.mate > 0) return `M${sample.mate}`;
    if (sample.mate < 0) return `−M${Math.abs(sample.mate)}`;
    return 'M0';
  }
  if (typeof sample.whiteCp === 'number' && Number.isFinite(sample.whiteCp)) {
    const pawns = sample.whiteCp / 100;
    if (Math.abs(pawns) < 0.05) return '0.0';
    const absText = Math.abs(pawns).toFixed(1);
    return pawns > 0 ? `+${absText}` : `−${absText}`;
  }
  return '—';
}

export function buildAnalysisCommands(fen: string, depth = 10, movetimeMs = 400): string[] {
  const safeDepth = Math.max(1, Math.floor(depth));
  const safeTime = Math.max(50, Math.floor(movetimeMs));
  return [
    'setoption name Skill Level value 20',
    'setoption name UCI_LimitStrength value false',
    `position fen ${fen}`,
    `go depth ${safeDepth} movetime ${safeTime}`,
  ];
}
