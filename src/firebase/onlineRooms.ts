import {
  collection,
  doc,
  getDoc,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  type Timestamp,
  type Unsubscribe,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import { getFirebaseBundle } from './firebaseClient';
import {
  generateRoomCode,
  normalizeHostSettings,
  normalizeRoomCode,
  resolveDisplayName,
  type MatchHostSettings,
} from '../chess/multiplayerState';
import {
  normalizePieceSkin,
  type PieceSkin,
  type SideColor,
} from '../settings/gameSettings';

export type OnlineRoomStatus = 'waiting' | 'playing' | 'ended';
export type OnlineEndReason =
  | ''
  | 'checkmate_w'
  | 'checkmate_b'
  | 'stalemate'
  | 'resign_w'
  | 'resign_b'
  | 'timeout_w'
  | 'timeout_b';

export interface OnlineRoomDoc {
  code: string;
  status: OnlineRoomStatus;
  hostUid: string;
  whiteUid: string | null;
  blackUid: string | null;
  whiteName: string | null;
  blackName: string | null;
  whiteSkin: PieceSkin;
  blackSkin: PieceSkin;
  hostSettings: MatchHostSettings;
  turn: SideColor;
  moveSeq: number;
  whiteClockMs: number;
  blackClockMs: number;
  clockRunning: boolean;
  lastMoveAtMs: number;
  resetCount: number;
  endReason: OnlineEndReason;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface OnlineMoveDoc {
  seq: number;
  color: SideColor;
  from: { r: number; c: number };
  to: { r: number; c: number };
  promotion: 'queen' | 'rook' | 'bishop' | 'knight' | null;
  byUid: string;
  createdAt?: Timestamp;
}

function safeDisplayName(user: User, displayName?: string): string {
  return resolveDisplayName(displayName, user);
}

function clampClockMs(ms: number): number {
  if (!Number.isFinite(ms)) return 0;
  return Math.round(Math.max(0, Math.min(10_800_000, ms)));
}

export async function createOnlineRoom(params: {
  user: User;
  hostSide: SideColor;
  hostSkin: PieceSkin;
  hostSettings: MatchHostSettings;
  displayName?: string;
}): Promise<{ code: string; color: SideColor; room: OnlineRoomDoc }> {
  const { db } = getFirebaseBundle();
  const hostSettings = normalizeHostSettings(params.hostSettings);
  const hostSkin = normalizePieceSkin(params.hostSkin);
  const side: SideColor = params.hostSide === 'b' ? 'b' : 'w';
  const name = safeDisplayName(params.user, params.displayName);

  // Try up to 6 generated codes to avoid collisions
  for (let attempt = 0; attempt < 6; attempt++) {
    const code = generateRoomCode();
    const roomRef = doc(db, 'rooms', code);
    const existing = await getDoc(roomRef);
    if (existing.exists()) continue;

    const payload = {
      code,
      status: 'waiting' as OnlineRoomStatus,
      hostUid: params.user.uid,
      whiteUid: side === 'w' ? params.user.uid : null,
      blackUid: side === 'b' ? params.user.uid : null,
      whiteName: side === 'w' ? name : null,
      blackName: side === 'b' ? name : null,
      whiteSkin: side === 'w' ? hostSkin : 'marble',
      blackSkin: side === 'b' ? hostSkin : 'marble',
      hostSettings,
      turn: 'w' as SideColor,
      moveSeq: 0,
      whiteClockMs: hostSettings.timeControl.whiteSeconds * 1000,
      blackClockMs: hostSettings.timeControl.blackSeconds * 1000,
      clockRunning: false,
      lastMoveAtMs: Date.now(),
      resetCount: 0,
      endReason: '' as OnlineEndReason,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    const created = await runTransaction(db, async (tx) => {
      const snap = await tx.get(roomRef);
      if (snap.exists()) return false;
      tx.set(roomRef, payload);
      return true;
    });

    if (created) {
      return {
        code,
        color: side,
        room: payload as unknown as OnlineRoomDoc,
      };
    }
  }

  throw new Error('Could not generate a unique room code. Please try again.');
}

export async function joinOnlineRoom(params: {
  user: User;
  rawCode: string;
  preferredSkin: PieceSkin;
  displayName?: string;
}): Promise<{ code: string; color: SideColor; room: OnlineRoomDoc; reconnected: boolean }> {
  const code = normalizeRoomCode(params.rawCode);
  if (!code) {
    throw new Error('Enter a valid 6-character room code (no 0, O, 1, or I).');
  }
  const { db } = getFirebaseBundle();
  const roomRef = doc(db, 'rooms', code);
  const skin = normalizePieceSkin(params.preferredSkin);
  const name = safeDisplayName(params.user, params.displayName);

  return runTransaction(db, async (tx) => {
    const snap = await tx.get(roomRef);
    if (!snap.exists()) {
      throw new Error(`Room ${code} was not found.`);
    }
    const data = snap.data() as OnlineRoomDoc;

    // Reconnect if user already holds a seat
    if (data.whiteUid === params.user.uid) {
      return { code, color: 'w' as SideColor, room: data, reconnected: true };
    }
    if (data.blackUid === params.user.uid) {
      return { code, color: 'b' as SideColor, room: data, reconnected: true };
    }

    if (data.status !== 'waiting') {
      throw new Error(`Room ${code} is already full.`);
    }

    const tcEnabled = Boolean(data.hostSettings?.timeControl?.enabled);
    const startedAtMs = Date.now();

    if (data.whiteUid === null) {
      const update = {
        whiteUid: params.user.uid,
        whiteName: name,
        whiteSkin: skin,
        status: 'playing' as OnlineRoomStatus,
        clockRunning: tcEnabled,
        lastMoveAtMs: startedAtMs,
        updatedAt: serverTimestamp(),
      };
      tx.update(roomRef, update);
      return {
        code,
        color: 'w' as SideColor,
        room: { ...data, ...update, updatedAt: data.updatedAt } as OnlineRoomDoc,
        reconnected: false,
      };
    }

    if (data.blackUid === null) {
      const update = {
        blackUid: params.user.uid,
        blackName: name,
        blackSkin: skin,
        status: 'playing' as OnlineRoomStatus,
        clockRunning: tcEnabled,
        lastMoveAtMs: startedAtMs,
        updatedAt: serverTimestamp(),
      };
      tx.update(roomRef, update);
      return {
        code,
        color: 'b' as SideColor,
        room: { ...data, ...update, updatedAt: data.updatedAt } as OnlineRoomDoc,
        reconnected: false,
      };
    }

    throw new Error(`Room ${code} is already full.`);
  });
}

export async function updateOnlineSideSkin(params: {
  code: string;
  side: SideColor;
  skin: PieceSkin;
}): Promise<void> {
  const { db } = getFirebaseBundle();
  const roomRef = doc(db, 'rooms', params.code);
  const safeSkin = normalizePieceSkin(params.skin);
  await runTransaction(db, async (tx) => {
    const snap = await tx.get(roomRef);
    if (!snap.exists()) return;
    if (params.side === 'w') {
      tx.update(roomRef, { whiteSkin: safeSkin, updatedAt: serverTimestamp() });
    } else {
      tx.update(roomRef, { blackSkin: safeSkin, updatedAt: serverTimestamp() });
    }
  });
}

export async function updateOnlineHostSettings(params: {
  code: string;
  hostSettings: MatchHostSettings;
}): Promise<void> {
  const { db } = getFirebaseBundle();
  const roomRef = doc(db, 'rooms', params.code);
  const hs = normalizeHostSettings(params.hostSettings);
  await runTransaction(db, async (tx) => {
    const snap = await tx.get(roomRef);
    if (!snap.exists()) throw new Error('Room no longer exists.');
    const data = snap.data() as OnlineRoomDoc;
    if (data.moveSeq !== 0 || data.endReason !== '') {
      throw new Error('Board and time settings can only be changed before the first move.');
    }
    tx.update(roomRef, {
      hostSettings: hs,
      whiteClockMs: hs.timeControl.whiteSeconds * 1000,
      blackClockMs: hs.timeControl.blackSeconds * 1000,
      clockRunning: data.status === 'playing' && hs.timeControl.enabled,
      lastMoveAtMs: Date.now(),
      updatedAt: serverTimestamp(),
    });
  });
}

export async function submitOnlineMove(params: {
  code: string;
  user: User;
  round: number;
  expectedSeq: number;
  color: SideColor;
  from: { r: number; c: number };
  to: { r: number; c: number };
  promotion: 'queen' | 'rook' | 'bishop' | 'knight' | null;
  whiteClockMs: number;
  blackClockMs: number;
  clockRunning: boolean;
  endReason?: OnlineEndReason;
}): Promise<void> {
  const { db } = getFirebaseBundle();
  const roomRef = doc(db, 'rooms', params.code);
  const moveRef = doc(
    db,
    'rooms',
    params.code,
    'rounds',
    String(params.round),
    'moves',
    String(params.expectedSeq)
  );
  const endReason: OnlineEndReason = params.endReason || '';
  const nextStatus: OnlineRoomStatus = endReason ? 'ended' : 'playing';

  await runTransaction(db, async (tx) => {
    const snap = await tx.get(roomRef);
    if (!snap.exists()) throw new Error('Room not found.');
    const data = snap.data() as OnlineRoomDoc;

    if (data.resetCount !== params.round) {
      throw new Error('A new round has started.');
    }
    if (data.status !== 'playing' || data.endReason !== '') {
      throw new Error('This match has already ended.');
    }
    if (data.turn !== params.color) {
      throw new Error('It is not your turn.');
    }
    if (data.moveSeq + 1 !== params.expectedSeq) {
      throw new Error('Move out of sync. Please wait for the latest board state.');
    }

    const nextTurn: SideColor = params.color === 'w' ? 'b' : 'w';
    tx.set(moveRef, {
      seq: params.expectedSeq,
      color: params.color,
      from: { r: params.from.r, c: params.from.c },
      to: { r: params.to.r, c: params.to.c },
      promotion: params.promotion || null,
      byUid: params.user.uid,
      createdAt: serverTimestamp(),
    });
    tx.update(roomRef, {
      turn: nextTurn,
      moveSeq: params.expectedSeq,
      whiteClockMs: clampClockMs(params.whiteClockMs),
      blackClockMs: clampClockMs(params.blackClockMs),
      clockRunning: endReason ? false : Boolean(params.clockRunning),
      lastMoveAtMs: Date.now(),
      status: nextStatus,
      endReason,
      updatedAt: serverTimestamp(),
    });
  });
}

export async function resignOnlineRoom(params: {
  code: string;
  color: SideColor;
}): Promise<void> {
  const { db } = getFirebaseBundle();
  const roomRef = doc(db, 'rooms', params.code);
  const endReason: OnlineEndReason = params.color === 'w' ? 'resign_w' : 'resign_b';
  await runTransaction(db, async (tx) => {
    const snap = await tx.get(roomRef);
    if (!snap.exists()) return;
    const data = snap.data() as OnlineRoomDoc;
    if (data.status !== 'playing' || data.endReason !== '') return;
    tx.update(roomRef, {
      status: 'ended',
      endReason,
      clockRunning: false,
      updatedAt: serverTimestamp(),
    });
  });
}

export async function flagOnlineRoomTimeout(params: {
  code: string;
  flaggedColor: SideColor;
}): Promise<void> {
  const { db } = getFirebaseBundle();
  const roomRef = doc(db, 'rooms', params.code);
  const endReason: OnlineEndReason = params.flaggedColor === 'w' ? 'timeout_w' : 'timeout_b';
  await runTransaction(db, async (tx) => {
    const snap = await tx.get(roomRef);
    if (!snap.exists()) return;
    const data = snap.data() as OnlineRoomDoc;
    if (data.status !== 'playing' || data.endReason !== '') return;
    if (!data.hostSettings.timeControl.enabled) return;
    tx.update(roomRef, {
      status: 'ended',
      endReason,
      clockRunning: false,
      whiteClockMs: params.flaggedColor === 'w' ? 0 : data.whiteClockMs,
      blackClockMs: params.flaggedColor === 'b' ? 0 : data.blackClockMs,
      updatedAt: serverTimestamp(),
    });
  });
}

export async function requestOnlineRematch(code: string): Promise<void> {
  const { db } = getFirebaseBundle();
  const roomRef = doc(db, 'rooms', code);
  await runTransaction(db, async (tx) => {
    const snap = await tx.get(roomRef);
    if (!snap.exists()) throw new Error('Room not found.');
    const data = snap.data() as OnlineRoomDoc;
    if (!data.whiteUid || !data.blackUid) {
      throw new Error('Wait for your opponent to join before rematching.');
    }
    if (data.status !== 'ended') {
      throw new Error('Finish or resign the current game before starting a rematch.');
    }
    const tc = data.hostSettings.timeControl;
    tx.update(roomRef, {
      status: 'playing',
      turn: 'w',
      moveSeq: 0,
      whiteClockMs: tc.whiteSeconds * 1000,
      blackClockMs: tc.blackSeconds * 1000,
      clockRunning: Boolean(tc.enabled),
      lastMoveAtMs: Date.now(),
      resetCount: data.resetCount + 1,
      endReason: '',
      updatedAt: serverTimestamp(),
    });
  });
}

export function subscribeToOnlineRoom(
  code: string,
  onRoom: (room: OnlineRoomDoc | null) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const { db } = getFirebaseBundle();
  const roomRef = doc(db, 'rooms', code);
  return onSnapshot(
    roomRef,
    (snap) => onRoom(snap.exists() ? (snap.data() as OnlineRoomDoc) : null),
    (err) => onError?.(err)
  );
}

export function subscribeToRoundMoves(
  code: string,
  round: number,
  onMoves: (moves: OnlineMoveDoc[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const { db } = getFirebaseBundle();
  const movesRef = collection(db, 'rooms', code, 'rounds', String(round), 'moves');
  const q = query(movesRef, orderBy('seq', 'asc'));
  return onSnapshot(
    q,
    (snap) => {
      const moves = snap.docs.map((d) => d.data() as OnlineMoveDoc);
      onMoves(moves);
    },
    (err) => onError?.(err)
  );
}
