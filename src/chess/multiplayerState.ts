import {
  DEFAULT_BOARD_SKIN,
  DEFAULT_PIECE_SKIN,
  normalizeBoardSkin,
  normalizePieceSkin,
  type BoardSkin,
  type PieceSkin,
  type SideColor,
} from '../settings/gameSettings.ts';

export type TimeControlPresetId = 'unlimited' | 'bullet_1_0' | 'blitz_3_2' | 'blitz_5_0' | 'rapid_10_0' | 'rapid_15_10' | 'custom';

export interface TimeControlConfig {
  enabled: boolean;
  whiteSeconds: number;
  blackSeconds: number;
  incrementSeconds: number;
}

export interface TimeControlPreset {
  id: TimeControlPresetId;
  label: string;
  config: TimeControlConfig;
}

export const MIN_PLAYER_TIME_SECONDS = 15;
export const MAX_PLAYER_TIME_SECONDS = 3 * 60 * 60; // 3 hours
export const MAX_INCREMENT_SECONDS = 180;

export const TIME_CONTROL_PRESETS: ReadonlyArray<TimeControlPreset> = [
  { id: 'unlimited', label: 'No Limit', config: { enabled: false, whiteSeconds: 600, blackSeconds: 600, incrementSeconds: 0 } },
  { id: 'bullet_1_0', label: 'Bullet 1+0', config: { enabled: true, whiteSeconds: 60, blackSeconds: 60, incrementSeconds: 0 } },
  { id: 'blitz_3_2', label: 'Blitz 3+2', config: { enabled: true, whiteSeconds: 180, blackSeconds: 180, incrementSeconds: 2 } },
  { id: 'blitz_5_0', label: 'Blitz 5+0', config: { enabled: true, whiteSeconds: 300, blackSeconds: 300, incrementSeconds: 0 } },
  { id: 'rapid_10_0', label: 'Rapid 10+0', config: { enabled: true, whiteSeconds: 600, blackSeconds: 600, incrementSeconds: 0 } },
  { id: 'rapid_15_10', label: 'Rapid 15+10', config: { enabled: true, whiteSeconds: 900, blackSeconds: 900, incrementSeconds: 10 } },
];

export interface MatchHostSettings {
  boardSkin: BoardSkin;
  disablePieceAnimations: boolean;
  disableCinematicCaptures: boolean;
  cinematicOverrideFreeCam: boolean;
  timeControl: TimeControlConfig;
}

export interface LocalMatchConfig {
  hostSettings: MatchHostSettings;
  whiteSkin: PieceSkin;
  blackSkin: PieceSkin;
  autoFlipCamera: boolean;
}

export interface DualClockState {
  enabled: boolean;
  whiteMs: number;
  blackMs: number;
  incrementMs: number;
  running: boolean;
  activeColor: SideColor;
  flaggedColor: SideColor | null;
  lastTickMs: number;
}

export interface ValidatedMovePayload {
  seq: number;
  color: SideColor;
  from: { r: number; c: number };
  to: { r: number; c: number };
  promotion: 'queen' | 'rook' | 'bishop' | 'knight' | null;
}

const VALID_ROOM_CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const ROOM_CODE_REGEX = /^[A-HJ-NP-Z2-9]{6}$/;
const PROMO_PIECES = new Set(['queen', 'rook', 'bishop', 'knight']);

/**
 * Generates a 6-character uppercase room code avoiding ambiguous characters (0/O, 1/I).
 */
export function generateRoomCode(rng: () => number = Math.random): string {
  let code = '';
  for (let i = 0; i < 6; i++) {
    const idx = Math.floor(rng() * VALID_ROOM_CODE_CHARS.length);
    code += VALID_ROOM_CODE_CHARS[Math.max(0, Math.min(VALID_ROOM_CODE_CHARS.length - 1, idx))];
  }
  return code;
}

/** Normalizes and validates a user-entered room code (supports legacy 4-char or new 6-char codes). */
export function normalizeRoomCode(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (cleaned.length === 6 && ROOM_CODE_REGEX.test(cleaned)) return cleaned;
  return null;
}

export function clampTimeSeconds(value: unknown, fallback = 600): number {
  const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN;
  if (!Number.isFinite(n)) return fallback;
  return Math.round(Math.max(MIN_PLAYER_TIME_SECONDS, Math.min(MAX_PLAYER_TIME_SECONDS, n)));
}

export function clampIncrementSeconds(value: unknown, fallback = 0): number {
  const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN;
  if (!Number.isFinite(n)) return fallback;
  return Math.round(Math.max(0, Math.min(MAX_INCREMENT_SECONDS, n)));
}

export function normalizeTimeControl(raw: Partial<TimeControlConfig> | null | undefined): TimeControlConfig {
  if (!raw || typeof raw !== 'object') {
    return { enabled: false, whiteSeconds: 600, blackSeconds: 600, incrementSeconds: 0 };
  }
  return {
    enabled: Boolean(raw.enabled),
    whiteSeconds: clampTimeSeconds(raw.whiteSeconds, 600),
    blackSeconds: clampTimeSeconds(raw.blackSeconds, 600),
    incrementSeconds: clampIncrementSeconds(raw.incrementSeconds, 0),
  };
}

export function normalizeHostSettings(raw: Partial<MatchHostSettings> | null | undefined): MatchHostSettings {
  return {
    boardSkin: normalizeBoardSkin(raw?.boardSkin ?? DEFAULT_BOARD_SKIN),
    disablePieceAnimations: Boolean(raw?.disablePieceAnimations),
    disableCinematicCaptures: Boolean(raw?.disableCinematicCaptures),
    cinematicOverrideFreeCam: raw?.cinematicOverrideFreeCam !== false,
    timeControl: normalizeTimeControl(raw?.timeControl),
  };
}

export function normalizeLocalMatchConfig(raw: Partial<LocalMatchConfig> | null | undefined): LocalMatchConfig {
  return {
    hostSettings: normalizeHostSettings(raw?.hostSettings),
    whiteSkin: normalizePieceSkin(raw?.whiteSkin ?? DEFAULT_PIECE_SKIN),
    blackSkin: normalizePieceSkin(raw?.blackSkin ?? DEFAULT_PIECE_SKIN),
    autoFlipCamera: Boolean(raw?.autoFlipCamera),
  };
}

export function createDualClockState(
  config: TimeControlConfig,
  nowMs = Date.now(),
  startRunning = false
): DualClockState {
  const tc = normalizeTimeControl(config);
  return {
    enabled: tc.enabled,
    whiteMs: tc.whiteSeconds * 1000,
    blackMs: tc.blackSeconds * 1000,
    incrementMs: tc.incrementSeconds * 1000,
    running: Boolean(tc.enabled && startRunning),
    activeColor: 'w',
    flaggedColor: null,
    lastTickMs: nowMs,
  };
}

/** Whether an online room is eligible for a rematch (only once ended with both seats filled). */
export function canRematchOnlineRoom(
  status: 'waiting' | 'playing' | 'ended' | null | undefined,
  whiteUid: string | null | undefined,
  blackUid: string | null | undefined
): boolean {
  return status === 'ended' && Boolean(whiteUid && blackUid);
}

/**
 * Advances the active player's chess clock by elapsed wall time and marks a flag when reaching zero.
 */
export function tickDualClock(clock: DualClockState, nowMs: number, paused = false): DualClockState {
  if (!clock.enabled || clock.flaggedColor) {
    return { ...clock, lastTickMs: nowMs };
  }
  if (!clock.running || paused) {
    return { ...clock, lastTickMs: nowMs };
  }
  const deltaMs = Math.max(0, nowMs - clock.lastTickMs);
  if (deltaMs === 0) return clock;

  if (clock.activeColor === 'w') {
    const nextWhite = Math.max(0, clock.whiteMs - deltaMs);
    return {
      ...clock,
      whiteMs: nextWhite,
      running: nextWhite > 0,
      flaggedColor: nextWhite <= 0 ? 'w' : null,
      lastTickMs: nowMs,
    };
  }
  const nextBlack = Math.max(0, clock.blackMs - deltaMs);
  return {
    ...clock,
    blackMs: nextBlack,
    running: nextBlack > 0,
    flaggedColor: nextBlack <= 0 ? 'b' : null,
    lastTickMs: nowMs,
  };
}

/**
 * Applies increment after `movingColor` completes a legal move and starts the opponent's clock.
 * Note: Chess clocks traditionally start after White's first move (or on first move made).
 */
export function completeMoveOnClock(
  clock: DualClockState,
  movingColor: SideColor,
  nowMs: number,
  gameOver: boolean
): DualClockState {
  if (!clock.enabled) return { ...clock, lastTickMs: nowMs };
  const ticked = tickDualClock(clock, nowMs, false);
  if (ticked.flaggedColor) return ticked;
  const nextTurn: SideColor = movingColor === 'w' ? 'b' : 'w';
  const inc = ticked.incrementMs;
  return {
    ...ticked,
    whiteMs: movingColor === 'w' ? ticked.whiteMs + inc : ticked.whiteMs,
    blackMs: movingColor === 'b' ? ticked.blackMs + inc : ticked.blackMs,
    activeColor: nextTurn,
    running: !gameOver,
    lastTickMs: nowMs,
  };
}

/**
 * Formats remaining clock milliseconds as MM:SS (or H:MM:SS for >= 1 hour, M:SS.t under 10s).
 */
export function formatClockMs(ms: number): string {
  const safeMs = Math.max(0, Number.isFinite(ms) ? ms : 0);
  if (safeMs < 10_000) {
    const totalTenths = Math.floor(safeMs / 100);
    const secs = Math.floor(totalTenths / 10);
    const tenths = totalTenths % 10;
    return `0:${String(secs).padStart(2, '0')}.${tenths}`;
  }
  const totalSec = Math.ceil(safeMs / 1000);
  const hours = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (hours > 0) {
    return `${hours}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

/**
 * Strictly validates an untrusted remote move payload before it may touch local game state.
 */
export function validateUntrustedMovePayload(
  raw: unknown,
  expectedSeq: number,
  expectedTurn: SideColor
): { ok: true; value: ValidatedMovePayload } | { ok: false; reason: string } {
  if (!raw || typeof raw !== 'object') {
    return { ok: false, reason: 'Invalid move object' };
  }
  const obj = raw as Record<string, unknown>;
  const seq = typeof obj.seq === 'number' && Number.isInteger(obj.seq) ? obj.seq : -1;
  if (seq !== expectedSeq) {
    return { ok: false, reason: `Unexpected move sequence ${seq} (expected ${expectedSeq})` };
  }
  if (obj.color !== expectedTurn) {
    return { ok: false, reason: `Out-of-turn move color ${String(obj.color)}` };
  }
  const from = obj.from as Record<string, unknown> | undefined;
  const to = obj.to as Record<string, unknown> | undefined;
  const validCoord = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < 8;
  if (!from || !to || !validCoord(from.r) || !validCoord(from.c) || !validCoord(to.r) || !validCoord(to.c)) {
    return { ok: false, reason: 'Invalid board coordinates' };
  }
  if (from.r === to.r && from.c === to.c) {
    return { ok: false, reason: 'Origin and destination squares match' };
  }
  let promotion: ValidatedMovePayload['promotion'] = null;
  if (obj.promotion !== undefined && obj.promotion !== null && obj.promotion !== '') {
    if (typeof obj.promotion !== 'string' || !PROMO_PIECES.has(obj.promotion)) {
      return { ok: false, reason: 'Invalid promotion piece' };
    }
    promotion = obj.promotion as ValidatedMovePayload['promotion'];
  }
  return {
    ok: true,
    value: {
      seq,
      color: expectedTurn,
      from: { r: from.r, c: from.c },
      to: { r: to.r, c: to.c },
      promotion,
    },
  };
}

/** Checks whether a user UID is authorized to edit a side's piece skin. */
export function canUserEditSideSkin(
  userUid: string | null,
  side: SideColor,
  seats: { whiteUid: string | null; blackUid: string | null }
): boolean {
  if (!userUid) return false;
  return side === 'w' ? seats.whiteUid === userUid : seats.blackUid === userUid;
}

/** Checks whether a user UID is the match host authorized to change board/controls/time settings. */
export function canUserEditHostSettings(userUid: string | null, hostUid: string | null): boolean {
  return Boolean(userUid && hostUid && userUid === hostUid);
}

/** firestore.rules: whiteName / blackName must be null or a string of at most 40 characters. */
export const MAX_DISPLAY_NAME_LENGTH = 40;

function cleanDisplayName(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const collapsed = raw.replace(/\s+/g, ' ').trim();
  // Slice by code points so a surrogate pair (e.g. emoji) is never split, then keep within 40 UTF-16 units for rules size().
  let out = Array.from(collapsed).slice(0, MAX_DISPLAY_NAME_LENGTH).join('');
  while (out.length > MAX_DISPLAY_NAME_LENGTH) out = Array.from(out).slice(0, -1).join('');
  return out.trim();
}

/**
 * Picks the online seat name: custom nickname if given, else the account's display name,
 * else the email local part, else 'Guest'. Always non-empty and at most 40 characters.
 */
export function resolveDisplayName(
  custom: unknown,
  user?: { displayName?: string | null; email?: string | null } | null
): string {
  return (
    cleanDisplayName(custom) ||
    cleanDisplayName(user?.displayName) ||
    cleanDisplayName(user?.email?.split('@')[0]) ||
    'Guest'
  );
}
