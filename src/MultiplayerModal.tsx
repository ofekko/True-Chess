import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import type { Unsubscribe } from 'firebase/firestore';
import {
  BOARD_SKIN_OPTIONS,
  PIECE_SKIN_OPTIONS,
  gameSettings,
  type BoardSkin,
  type PieceSkin,
  type SideColor,
} from './settings/gameSettings';
import {
  TIME_CONTROL_PRESETS,
  canRematchOnlineRoom,
  clampIncrementSeconds,
  clampTimeSeconds,
  MAX_DISPLAY_NAME_LENGTH,
  normalizeRoomCode,
  type LocalMatchConfig,
  type MatchHostSettings,
  type TimeControlPresetId,
} from './chess/multiplayerState';
import {
  ensureSignedInUser,
  signInWithGoogleAccount,
  signOutAccount,
  subscribeAuthState,
} from './firebase/firebaseClient';
import {
  createOnlineRoom,
  flagOnlineRoomTimeout,
  joinOnlineRoom,
  requestOnlineRematch,
  resignOnlineRoom,
  submitOnlineMove,
  subscribeToOnlineRoom,
  subscribeToRoundMoves,
  updateOnlineHostSettings,
  updateOnlineSideSkin,
  type OnlineEndReason,
  type OnlineMoveDoc,
  type OnlineRoomDoc,
} from './firebase/onlineRooms';
import { uiParticles } from './particles/uiOverlay';
import SkinSwatchPicker from './SkinSwatchPicker';
import { OrnateFrame } from './components/OrnateAssets';

interface MultiplayerSnapshot {
  gameMode: 'single' | 'local' | 'multi';
  roomCode: string | null;
  playerColor: SideColor;
  currentTurn: SideColor;
  gameOver: boolean;
  gameEndReason: string;
  localAutoFlipCamera: boolean;
  whiteSkin: PieceSkin;
  blackSkin: PieceSkin;
}

interface OnlineBridge {
  onLocalMove: (payload: {
    round: number;
    expectedSeq: number;
    color: SideColor;
    from: { r: number; c: number };
    to: { r: number; c: number };
    promotion: 'queen' | 'rook' | 'bishop' | 'knight' | null;
    whiteClockMs: number;
    blackClockMs: number;
    clockRunning: boolean;
    endReason: OnlineEndReason;
  }) => Promise<void>;
  onResign: (color: SideColor) => Promise<void>;
  onTimeout: (flaggedColor: SideColor) => Promise<void>;
  onRematch: () => Promise<void>;
  onLeave: () => void;
}

interface WizardChessApi {
  startLocalPassAndPlay?: (cfg: LocalMatchConfig) => MultiplayerSnapshot;
  enterOnlineRoom?: (room: OnlineRoomDoc, color: SideColor, bridge: OnlineBridge) => MultiplayerSnapshot;
  applyOnlineRoomDoc?: (room: OnlineRoomDoc) => void;
  applyOnlineMoves?: (moves: OnlineMoveDoc[]) => void;
  exitToSinglePlayer?: () => MultiplayerSnapshot;
  rematchCurrentGame?: () => boolean;
  resignCurrentMatch?: () => boolean;
  setSidePieceSkin?: (side: SideColor, skin: string) => void;
  getMultiplayerSnapshot?: () => MultiplayerSnapshot;
}

function getApi(): WizardChessApi | undefined {
  return (window as unknown as { wizardChess?: WizardChessApi }).wizardChess;
}

export type ModalTab = 'local' | 'online';
type OnlineSubTab = 'create' | 'join';

const DISPLAY_NAME_STORAGE_KEY = 'truechess:displayName';

const TIME_CHIP_LABELS: Record<TimeControlPresetId, string> = {
  unlimited: 'No Limit',
  bullet_1_0: '1+0',
  blitz_3_2: '3+2',
  blitz_5_0: '5+0',
  rapid_10_0: '10+0',
  rapid_15_10: '15+10',
  custom: 'Custom',
};

function readStoredDisplayName(): string | null {
  try {
    return window.localStorage.getItem(DISPLAY_NAME_STORAGE_KEY);
  } catch {
    return null;
  }
}

function storeDisplayName(value: string): void {
  try {
    window.localStorage.setItem(DISPLAY_NAME_STORAGE_KEY, value);
  } catch {
    // Storage unavailable (private mode / blocked); the name still works for this session.
  }
}

function authErrorCode(err: unknown): string {
  return typeof err === 'object' && err !== null && 'code' in err ? String((err as { code: unknown }).code) : '';
}

function describeOnlineError(err: unknown, fallback: string): string {
  if (authErrorCode(err) === 'auth/operation-not-allowed') {
    return 'Guest play is unavailable because Anonymous sign-in is not enabled for this app in Firebase.';
  }
  return err instanceof Error ? err.message : fallback;
}

function describeGoogleSignInError(err: unknown): string {
  const code = authErrorCode(err);
  if (code === 'auth/unauthorized-domain') {
    return 'This domain is not authorized for Google sign-in in Firebase.';
  }
  if (code === 'auth/operation-not-allowed') {
    return 'Google sign-in is not enabled for this app in Firebase. You can still play online as a guest.';
  }
  return err instanceof Error ? err.message : 'Google sign-in failed.';
}

export default function MultiplayerModal({
  open,
  onClose,
  initialInviteCode = '',
  requestedTab = null,
}: {
  open: boolean;
  onClose: () => void;
  initialInviteCode?: string;
  requestedTab?: ModalTab | null;
}) {
  const [tab, setTab] = useState<ModalTab>(initialInviteCode ? 'online' : 'local');
  const [onlineSubTab, setOnlineSubTab] = useState<OnlineSubTab>(initialInviteCode ? 'join' : 'create');
  const [snapshot, setSnapshot] = useState<MultiplayerSnapshot | null>(null);
  const [copiedField, setCopiedField] = useState<'code' | 'link' | null>(null);
  const [createSettingsOpen, setCreateSettingsOpen] = useState(false);
  const [hostSettingsOpen, setHostSettingsOpen] = useState(false);

  // Firebase Auth state
  const [user, setUser] = useState<User | null>(null);
  const [authBusy, setAuthBusy] = useState(false);

  // Active online room state
  const [onlineRoom, setOnlineRoom] = useState<OnlineRoomDoc | null>(null);
  const [onlineMyColor, setOnlineMyColor] = useState<SideColor>('w');
  const [onlineBusy, setOnlineBusy] = useState(false);
  const [onlineError, setOnlineError] = useState('');
  const [onlineNotice, setOnlineNotice] = useState('');
  const [joinCodeInput, setJoinCodeInput] = useState(initialInviteCode);
  const [hostSide, setHostSide] = useState<SideColor>('w');
  const [joinerSkin, setJoinerSkin] = useState<PieceSkin>(gameSettings.get().pieceSkin);
  const [displayName, setDisplayName] = useState<string>(() => readStoredDisplayName() ?? '');
  const displayNameTouchedRef = useRef(readStoredDisplayName() !== null);

  // Shared host & per-side settings (Pass & Play + Create Online Room)
  const initialSettings = gameSettings.get();
  const [whiteSkin, setWhiteSkin] = useState<PieceSkin>(initialSettings.pieceSkin);
  const [blackSkin, setBlackSkin] = useState<PieceSkin>(initialSettings.pieceSkin);
  const [boardSkin, setBoardSkin] = useState<BoardSkin>(initialSettings.boardSkin);
  const [autoFlipCamera, setAutoFlipCamera] = useState(true);
  const [disableAnimations, setDisableAnimations] = useState(false);
  const [disableCinematics, setDisableCinematics] = useState(false);
  const [cinematicOverride, setCinematicOverride] = useState(initialSettings.cinematicOverrideFreeCam);

  const [presetId, setPresetId] = useState<TimeControlPresetId>('rapid_10_0');
  const [timeEnabled, setTimeEnabled] = useState(true);
  const [whiteMinutes, setWhiteMinutes] = useState('10');
  const [blackMinutes, setBlackMinutes] = useState('10');
  const [incrementSec, setIncrementSec] = useState('0');

  const closeBtnRef = useRef<HTMLButtonElement>(null);
  const modalRef = useRef<HTMLDivElement>(null);
  const lastModalRect = useRef<DOMRect | null>(null);
  const roomUnsubRef = useRef<Unsubscribe | null>(null);
  const movesUnsubRef = useRef<Unsubscribe | null>(null);
  const activeRoundRef = useRef<number>(-1);
  const activeRoomCodeRef = useRef<string | null>(null);
  const userRef = useRef<User | null>(null);
  const copiedTimerRef = useRef<number | null>(null);

  useEffect(() => {
    userRef.current = user;
  }, [user]);

  useEffect(() => {
    if (open && requestedTab) {
      setTab(requestedTab);
    }
  }, [open, requestedTab]);

  useEffect(() => {
    if (displayNameTouchedRef.current || !user || user.isAnonymous || !user.displayName) return;
    setDisplayName(user.displayName.slice(0, MAX_DISPLAY_NAME_LENGTH));
  }, [user]);

  const handleDisplayNameChange = (value: string) => {
    displayNameTouchedRef.current = true;
    setDisplayName(value);
    storeDisplayName(value);
  };

  const cleanupOnlineListeners = useCallback(() => {
    roomUnsubRef.current?.();
    roomUnsubRef.current = null;
    movesUnsubRef.current?.();
    movesUnsubRef.current = null;
    activeRoundRef.current = -1;
    activeRoomCodeRef.current = null;
  }, []);

  useEffect(() => {
    const unsub = subscribeAuthState((u) => setUser(u));
    return () => {
      unsub();
      cleanupOnlineListeners();
      if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current);
    };
  }, [cleanupOnlineListeners]);

  useEffect(() => {
    const syncSnapshot = () => {
      const snap = getApi()?.getMultiplayerSnapshot?.();
      if (snap) setSnapshot(snap);
    };
    syncSnapshot();
    const onModeChange = (e: Event) => {
      const detail = (e as CustomEvent<MultiplayerSnapshot>).detail;
      if (detail) setSnapshot(detail);
      else syncSnapshot();
    };
    window.addEventListener('wizard-chess-mode-change', onModeChange);
    return () => window.removeEventListener('wizard-chess-mode-change', onModeChange);
  }, []);

  // Particle transition on modal open/close; re-measure on tab/step size changes
  useLayoutEffect(() => {
    if (open && modalRef.current) {
      lastModalRect.current = modalRef.current.getBoundingClientRect();
      uiParticles.panelTransition(lastModalRect.current, 'in');
    } else if (!open && lastModalRect.current) {
      uiParticles.panelTransition(lastModalRect.current, 'out');
      lastModalRect.current = null;
    }
  }, [open]);

  useLayoutEffect(() => {
    if (open && modalRef.current) {
      lastModalRect.current = modalRef.current.getBoundingClientRect();
    }
  }, [open, tab, onlineSubTab, onlineRoom, createSettingsOpen, hostSettingsOpen]);

  useEffect(() => {
    if (!open) return;
    const snap = getApi()?.getMultiplayerSnapshot?.();
    if (snap) {
      setSnapshot(snap);
      if (snap.gameMode === 'local') {
        setWhiteSkin(snap.whiteSkin);
        setBlackSkin(snap.blackSkin);
        setAutoFlipCamera(snap.localAutoFlipCamera);
      }
    }
    const prevFocus = document.activeElement as HTMLElement | null;
    requestAnimationFrame(() => closeBtnRef.current?.focus());

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      prevFocus?.focus?.();
    };
  }, [open, onClose]);

  const buildHostSettings = (): MatchHostSettings => ({
    boardSkin,
    disablePieceAnimations: disableAnimations,
    disableCinematicCaptures: disableCinematics,
    cinematicOverrideFreeCam: cinematicOverride,
    timeControl: {
      enabled: timeEnabled,
      whiteSeconds: clampTimeSeconds(Number(whiteMinutes) * 60, 300),
      blackSeconds: clampTimeSeconds(Number(blackMinutes) * 60, 300),
      incrementSeconds: clampIncrementSeconds(Number(incrementSec), 0),
    },
  });

  const attachOnlineRoom = useCallback((room: OnlineRoomDoc, color: SideColor) => {
    cleanupOnlineListeners();
    activeRoomCodeRef.current = room.code;
    setOnlineRoom(room);
    setOnlineMyColor(color);
    setBoardSkin(room.hostSettings.boardSkin);
    setDisableAnimations(room.hostSettings.disablePieceAnimations);
    setDisableCinematics(room.hostSettings.disableCinematicCaptures);
    setCinematicOverride(room.hostSettings.cinematicOverrideFreeCam);
    setTimeEnabled(room.hostSettings.timeControl.enabled);
    setWhiteMinutes(String(Math.round((room.hostSettings.timeControl.whiteSeconds / 60) * 10) / 10));
    setBlackMinutes(String(Math.round((room.hostSettings.timeControl.blackSeconds / 60) * 10) / 10));
    setIncrementSec(String(room.hostSettings.timeControl.incrementSeconds));
    setWhiteSkin(room.whiteSkin);
    setBlackSkin(room.blackSkin);

    const bridge: OnlineBridge = {
      onLocalMove: async (payload) => {
        const currentUser = userRef.current;
        const code = activeRoomCodeRef.current;
        if (!currentUser || !code) throw new Error('Not signed in');
        await submitOnlineMove({
          code,
          user: currentUser,
          round: payload.round,
          expectedSeq: payload.expectedSeq,
          color: payload.color,
          from: payload.from,
          to: payload.to,
          promotion: payload.promotion,
          whiteClockMs: payload.whiteClockMs,
          blackClockMs: payload.blackClockMs,
          clockRunning: payload.clockRunning,
          endReason: payload.endReason,
        });
      },
      onResign: async (resigningColor) => {
        const code = activeRoomCodeRef.current;
        if (!code) return;
        await resignOnlineRoom({ code, color: resigningColor }).catch(() => {});
      },
      onTimeout: async (flaggedColor) => {
        const code = activeRoomCodeRef.current;
        if (!code) return;
        await flagOnlineRoomTimeout({ code, flaggedColor }).catch(() => {});
      },
      onRematch: async () => {
        const code = activeRoomCodeRef.current;
        if (!code) return;
        await requestOnlineRematch(code).catch((err: unknown) => {
          setOnlineError(err instanceof Error ? err.message : 'Could not start rematch.');
        });
      },
      onLeave: () => {
        cleanupOnlineListeners();
        setOnlineRoom(null);
      },
    };

    getApi()?.enterOnlineRoom?.(room, color, bridge);

    const subscribeMovesForRound = (round: number) => {
      if (activeRoundRef.current === round) return;
      activeRoundRef.current = round;
      movesUnsubRef.current?.();
      movesUnsubRef.current = subscribeToRoundMoves(
        room.code,
        round,
        (moves) => {
          getApi()?.applyOnlineMoves?.(moves);
        },
        (err) => setOnlineError(err.message)
      );
    };

    subscribeMovesForRound(room.resetCount || 0);

    roomUnsubRef.current = subscribeToOnlineRoom(
      room.code,
      (latest) => {
        if (!latest) return;
        setOnlineRoom(latest);
        subscribeMovesForRound(latest.resetCount || 0);
        getApi()?.applyOnlineRoomDoc?.(latest);
      },
      (err) => setOnlineError(err.message)
    );
  }, [cleanupOnlineListeners]);

  if (!open) return null;

  const handlePresetChange = (nextId: TimeControlPresetId) => {
    setPresetId(nextId);
    if (nextId === 'custom') {
      setTimeEnabled(true);
      return;
    }
    const preset = TIME_CONTROL_PRESETS.find((p) => p.id === nextId);
    if (!preset) return;
    setTimeEnabled(preset.config.enabled);
    setWhiteMinutes(String(Math.round((preset.config.whiteSeconds / 60) * 10) / 10));
    setBlackMinutes(String(Math.round((preset.config.blackSeconds / 60) * 10) / 10));
    setIncrementSec(String(preset.config.incrementSeconds));
  };

  const handleStartLocal = () => {
    cleanupOnlineListeners();
    setOnlineRoom(null);
    const config: LocalMatchConfig = {
      whiteSkin,
      blackSkin,
      autoFlipCamera,
      hostSettings: buildHostSettings(),
    };
    getApi()?.startLocalPassAndPlay?.(config);
    onClose();
  };

  const handleRematch = () => {
    const started = getApi()?.rematchCurrentGame?.();
    if (started !== false) {
      onClose();
    }
  };

  const handleResign = () => {
    const resigned = getApi()?.resignCurrentMatch?.();
    if (resigned !== false) {
      onClose();
    }
  };

  const handleLeave = () => {
    cleanupOnlineListeners();
    setOnlineRoom(null);
    setOnlineNotice('');
    setOnlineError('');
    getApi()?.exitToSinglePlayer?.();
    onClose();
  };

  const handleLiveLocalSkinChange = (side: SideColor, nextSkin: PieceSkin) => {
    if (side === 'w') setWhiteSkin(nextSkin);
    else setBlackSkin(nextSkin);
    if (snapshot?.gameMode === 'local') {
      getApi()?.setSidePieceSkin?.(side, nextSkin);
    }
  };

  const handleSignIn = async () => {
    setAuthBusy(true);
    setOnlineError('');
    try {
      await signInWithGoogleAccount();
    } catch (err) {
      setOnlineError(describeGoogleSignInError(err));
    } finally {
      setAuthBusy(false);
    }
  };

  const handleSignOut = async () => {
    if (inOnlineMatch) return;
    setAuthBusy(true);
    try {
      if (snapshot?.gameMode === 'multi') {
        handleLeave();
      }
      await signOutAccount();
    } finally {
      setAuthBusy(false);
    }
  };

  const handleCreateOnline = async () => {
    setOnlineBusy(true);
    setOnlineError('');
    setOnlineNotice('');
    try {
      const activeUser = await ensureSignedInUser();
      userRef.current = activeUser;
      const hostSkin = hostSide === 'w' ? whiteSkin : blackSkin;
      const result = await createOnlineRoom({
        user: activeUser,
        hostSide,
        hostSkin,
        hostSettings: buildHostSettings(),
        displayName,
      });
      attachOnlineRoom(result.room, result.color);
      setOnlineNotice(`Room ${result.code} created! Share the code or invite link with your friend.`);
    } catch (err) {
      setOnlineError(describeOnlineError(err, 'Could not create private room.'));
    } finally {
      setOnlineBusy(false);
    }
  };

  const handleJoinOnline = async () => {
    const clean = normalizeRoomCode(joinCodeInput);
    if (!clean) {
      setOnlineError('Enter a valid 6-character room code (no 0, O, 1, or I).');
      return;
    }
    setOnlineBusy(true);
    setOnlineError('');
    setOnlineNotice('');
    try {
      const activeUser = await ensureSignedInUser();
      userRef.current = activeUser;
      const result = await joinOnlineRoom({
        user: activeUser,
        rawCode: clean,
        preferredSkin: joinerSkin,
        displayName,
      });
      attachOnlineRoom(result.room, result.color);
      if (result.reconnected) {
        setOnlineNotice(`Reconnected to room ${result.code} as ${result.color === 'w' ? 'White' : 'Black'}.`);
      } else {
        onClose();
      }
    } catch (err) {
      setOnlineError(describeOnlineError(err, 'Could not join room.'));
    } finally {
      setOnlineBusy(false);
    }
  };

  const handleMyOnlineSkinChange = async (nextSkin: PieceSkin) => {
    if (!onlineRoom) return;
    setOnlineError('');
    if (onlineMyColor === 'w') setWhiteSkin(nextSkin);
    else setBlackSkin(nextSkin);
    getApi()?.setSidePieceSkin?.(onlineMyColor, nextSkin);
    try {
      await updateOnlineSideSkin({ code: onlineRoom.code, side: onlineMyColor, skin: nextSkin });
    } catch (err) {
      setOnlineError(err instanceof Error ? err.message : 'Could not update your piece skin.');
    }
  };

  const handleUpdateOnlineHostSettings = async () => {
    if (!onlineRoom) return;
    setOnlineBusy(true);
    setOnlineError('');
    setOnlineNotice('');
    try {
      await updateOnlineHostSettings({
        code: onlineRoom.code,
        hostSettings: buildHostSettings(),
      });
      setOnlineNotice('Match settings updated.');
    } catch (err) {
      setOnlineError(err instanceof Error ? err.message : 'Could not update settings.');
    } finally {
      setOnlineBusy(false);
    }
  };

  const copyText = async (field: 'code' | 'link', text: string, message: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setOnlineNotice(message);
    } catch {
      setOnlineNotice(text);
    }
    setCopiedField(field);
    if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current);
    copiedTimerRef.current = window.setTimeout(() => setCopiedField(null), 1500);
  };

  const cinematicsActive = !disableAnimations && !disableCinematics;
  const inLocalMatch = snapshot?.gameMode === 'local';
  const inOnlineMatch = Boolean(onlineRoom && snapshot?.gameMode === 'multi');
  const isHost = Boolean(onlineRoom && user && onlineRoom.hostUid === user.uid);
  const canEditOnlineHostSettings = Boolean(isHost && onlineRoom && onlineRoom.moveSeq === 0 && onlineRoom.endReason === '');
  const inviteUrl = onlineRoom
    ? `${window.location.origin}${window.location.pathname}?room=${encodeURIComponent(onlineRoom.code)}`
    : '';
  const joinCodeValid = Boolean(normalizeRoomCode(joinCodeInput));
  const presetChipIds: TimeControlPresetId[] = [
    ...TIME_CONTROL_PRESETS.map((p) => p.id),
    'custom',
  ];

  const renderHostControls = () => (
    <div className="mp-host-controls">
      <div className="mp-field">
        <label className="settings-label" htmlFor="mp-board-skin">Board Skin</label>
        <select
          id="mp-board-skin"
          className="hud-select settings-select mp-full"
          value={boardSkin}
          onChange={(e) => setBoardSkin(e.target.value as BoardSkin)}
        >
          {BOARD_SKIN_OPTIONS.map((opt) => (
            <option key={opt.id} value={opt.id}>{opt.label}</option>
          ))}
        </select>
      </div>

      <div className="mp-toggles">
        {tab === 'local' && (
          <label className="settings-toggle" htmlFor="mp-auto-flip">
            <input
              type="checkbox"
              role="switch"
              id="mp-auto-flip"
              checked={autoFlipCamera}
              onChange={(e) => setAutoFlipCamera(e.target.checked)}
            />
            <span className="settings-toggle-text">
              <span className="settings-label">Auto-flip camera each turn</span>
              <span className="settings-hint">Rotates the view to face the active player after every move.</span>
            </span>
          </label>
        )}

        <label className="settings-toggle" htmlFor="mp-disable-anims">
          <input
            type="checkbox"
            role="switch"
            id="mp-disable-anims"
            checked={disableAnimations}
            onChange={(e) => setDisableAnimations(e.target.checked)}
          />
          <span className="settings-toggle-text">
            <span className="settings-label">Disable piece animations</span>
            <span className="settings-hint">Instant moves with no travel, lean, or bump reactions.</span>
          </span>
        </label>

        <label className="settings-toggle" htmlFor="mp-disable-cinematics">
          <input
            type="checkbox"
            role="switch"
            id="mp-disable-cinematics"
            checked={disableCinematics}
            onChange={(e) => setDisableCinematics(e.target.checked)}
          />
          <span className="settings-toggle-text">
            <span className="settings-label">Disable cinematic captures</span>
            <span className="settings-hint">Skips the duel camera; captured pieces shatter immediately.</span>
          </span>
        </label>

        <label
          className={'settings-toggle' + (cinematicsActive ? '' : ' is-disabled')}
          htmlFor="mp-cinematic-override"
        >
          <input
            type="checkbox"
            role="switch"
            id="mp-cinematic-override"
            checked={cinematicOverride}
            disabled={!cinematicsActive}
            onChange={(e) => setCinematicOverride(e.target.checked)}
          />
          <span className="settings-toggle-text">
            <span className="settings-label">Cinematic captures override free cam</span>
            <span className="settings-hint">
              {cinematicsActive
                ? 'Captures frame the duel then return your camera.'
                : 'Inactive while animations or cinematic captures are off.'}
            </span>
          </span>
        </label>
      </div>

      <div className="mp-field">
        <span className="settings-label">Time Control</span>
        <div className="mp-chip-grid" role="radiogroup" aria-label="Time control preset">
          {presetChipIds.map((pid) => {
            const active = presetId === pid;
            return (
              <button
                key={pid}
                type="button"
                role="radio"
                aria-checked={active}
                className={`mp-chip-btn ${active ? 'active' : ''}`}
                onClick={() => handlePresetChange(pid)}
              >
                {TIME_CHIP_LABELS[pid]}
              </button>
            );
          })}
        </div>
      </div>

      {timeEnabled && presetId === 'custom' && (
        <div className="mp-clock-grid">
          <div className="mp-field">
            <label className="settings-label" htmlFor="mp-white-min">White (min)</label>
            <input
              id="mp-white-min"
              type="number"
              className="mp-input"
              min={0.25}
              max={180}
              step={0.5}
              value={whiteMinutes}
              onChange={(e) => setWhiteMinutes(e.target.value)}
            />
          </div>
          <div className="mp-field">
            <label className="settings-label" htmlFor="mp-black-min">Black (min)</label>
            <input
              id="mp-black-min"
              type="number"
              className="mp-input"
              min={0.25}
              max={180}
              step={0.5}
              value={blackMinutes}
              onChange={(e) => setBlackMinutes(e.target.value)}
            />
          </div>
          <div className="mp-field">
            <label className="settings-label" htmlFor="mp-inc-sec">Inc (sec)</label>
            <input
              id="mp-inc-sec"
              type="number"
              className="mp-input"
              min={0}
              max={180}
              step={1}
              value={incrementSec}
              onChange={(e) => setIncrementSec(e.target.value)}
            />
          </div>
        </div>
      )}
    </div>
  );

  const onlineStatusText = onlineRoom
    ? onlineRoom.status === 'waiting'
      ? 'Waiting for opponent to join…'
      : onlineRoom.status === 'playing'
        ? 'Match in progress'
        : 'Match ended'
    : '';

  return (
    <div
      className="mp-backdrop"
      id="mp-modal-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      onPointerDown={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
    >
      <div className="mp-modal-elev">
        <div
          className="mp-modal engraved-panel ornate"
          id="mp-modal"
          ref={modalRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby="mp-modal-title"
        >
          <OrnateFrame />
          <div className="mp-sheet-handle" aria-hidden="true" />

          <div className="mp-header">
            <div>
              <div className="mp-eyebrow">Live &amp; Local</div>
              <h2 id="mp-modal-title" className="mp-title">Multiplayer</h2>
            </div>
            <button
              ref={closeBtnRef}
              type="button"
              className="settings-close"
              id="btn-mp-close"
              aria-label="Close multiplayer menu"
              onClick={onClose}
            >
              ✕
            </button>
          </div>

          <div className="mp-tabs" role="tablist" aria-label="Multiplayer modes">
            <button
              type="button"
              role="tab"
              id="mp-tab-local"
              aria-selected={tab === 'local'}
              aria-controls="mp-panel-local"
              className={`mp-tab ${tab === 'local' ? 'active' : ''}`}
              onClick={() => setTab('local')}
            >
              Pass &amp; Play
            </button>
            <button
              type="button"
              role="tab"
              id="mp-tab-online"
              aria-selected={tab === 'online'}
              aria-controls="mp-panel-online"
              className={`mp-tab ${tab === 'online' ? 'active' : ''}`}
              onClick={() => setTab('online')}
            >
              Online
            </button>
          </div>

          <div className="mp-body">
            {tab === 'local' && (
              <div id="mp-panel-local" role="tabpanel" aria-labelledby="mp-tab-local" className="mp-panel">
                {inLocalMatch && (
                  <div className="mp-active-banner">
                    <div>
                      <div className="mp-active-title">Pass &amp; Play Active</div>
                      <div className="mp-active-sub">No AI moves · Live skin changes apply right away</div>
                    </div>
                    <div className="mp-active-actions">
                      <button type="button" className="hud-btn mp-compact-btn" onClick={handleRematch}>
                        Rematch
                      </button>
                      <button type="button" className="hud-btn mp-compact-btn mp-danger-btn" onClick={handleLeave}>
                        Leave
                      </button>
                    </div>
                  </div>
                )}

                <div className="mp-field">
                  <span className="settings-label">White Pieces</span>
                  <SkinSwatchPicker
                    id="mp-white-skin"
                    label="White piece set"
                    options={PIECE_SKIN_OPTIONS}
                    value={whiteSkin}
                    onChange={(next) => handleLiveLocalSkinChange('w', next as PieceSkin)}
                    compact
                  />
                </div>

                <div className="mp-field">
                  <span className="settings-label">Black Pieces</span>
                  <SkinSwatchPicker
                    id="mp-black-skin"
                    label="Black piece set"
                    options={PIECE_SKIN_OPTIONS}
                    value={blackSkin}
                    onChange={(next) => handleLiveLocalSkinChange('b', next as PieceSkin)}
                    compact
                  />
                </div>

                {renderHostControls()}

                <div className="mp-footer-inline">
                  <span className="settings-hint">Runs fully offline on this device.</span>
                  <button
                    type="button"
                    id="btn-start-local-match"
                    className="mp-primary-btn"
                    onClick={handleStartLocal}
                  >
                    {inLocalMatch ? 'Restart With Settings' : 'Start Pass & Play'}
                  </button>
                </div>
              </div>
            )}

            {tab === 'online' && (
              <div id="mp-panel-online" role="tabpanel" aria-labelledby="mp-tab-online" className="mp-panel">
                {/* Auth pill row */}
                {user && !user.isAnonymous ? (
                  <div className="mp-auth-bar">
                    <div className="mp-auth-user">
                      <span className="mp-auth-dot" aria-hidden="true" />
                      <span>{user.displayName || user.email || 'Signed In'}</span>
                    </div>
                    {!inOnlineMatch && (
                      <button
                        type="button"
                        className="mp-text-btn"
                        disabled={authBusy}
                        onClick={handleSignOut}
                      >
                        Sign out
                      </button>
                    )}
                  </div>
                ) : (
                  !inOnlineMatch && (
                    <div className="mp-auth-bar">
                      <div className="mp-auth-user">
                        <span>Guest</span>
                      </div>
                      <button
                        type="button"
                        id="btn-mp-google-signin"
                        className="mp-text-btn"
                        disabled={authBusy || onlineBusy}
                        onClick={handleSignIn}
                      >
                        {authBusy ? 'Signing in…' : 'Sign in with Google'}
                      </button>
                    </div>
                  )
                )}

                {onlineError && <div className="mp-feedback error" role="alert">{onlineError}</div>}
                {onlineNotice && <div className="mp-feedback notice" role="status">{onlineNotice}</div>}

                {/* STEP 1: Not in room */}
                {!inOnlineMatch && (
                  <>
                    <div className="mp-field">
                      <label className="settings-label" htmlFor="mp-display-name">Display Name</label>
                      <input
                        id="mp-display-name"
                        type="text"
                        className="mp-input mp-input-lg"
                        maxLength={MAX_DISPLAY_NAME_LENGTH}
                        placeholder="Guest"
                        autoComplete="nickname"
                        value={displayName}
                        disabled={onlineBusy}
                        onChange={(e) => handleDisplayNameChange(e.target.value)}
                      />
                    </div>

                    <div className="segmented-control mp-subtabs" role="tablist" aria-label="Online room action">
                      <button
                        type="button"
                        role="tab"
                        id="mp-subtab-create"
                        aria-selected={onlineSubTab === 'create'}
                        className={`segmented-btn ${onlineSubTab === 'create' ? 'active' : ''}`}
                        onClick={() => setOnlineSubTab('create')}
                      >
                        Create
                      </button>
                      <button
                        type="button"
                        role="tab"
                        id="mp-subtab-join"
                        aria-selected={onlineSubTab === 'join'}
                        className={`segmented-btn ${onlineSubTab === 'join' ? 'active' : ''}`}
                        onClick={() => setOnlineSubTab('join')}
                      >
                        Join
                      </button>
                    </div>

                    {onlineSubTab === 'create' && (
                      <div className="mp-step-body">
                        <div className="mp-field">
                          <span className="settings-label">Your Side</span>
                          <div className="mp-side-picker">
                            <button
                              type="button"
                              aria-pressed={hostSide === 'w'}
                              className={`mp-side-tile ${hostSide === 'w' ? 'active' : ''}`}
                              onClick={() => setHostSide('w')}
                            >
                              <span className="side-glyph white" aria-hidden="true" />
                              <span>White</span>
                            </button>
                            <button
                              type="button"
                              aria-pressed={hostSide === 'b'}
                              className={`mp-side-tile ${hostSide === 'b' ? 'active' : ''}`}
                              onClick={() => setHostSide('b')}
                            >
                              <span className="side-glyph black" aria-hidden="true" />
                              <span>Black</span>
                            </button>
                          </div>
                        </div>

                        <div className="mp-field">
                          <span className="settings-label">Your Piece Skin</span>
                          <SkinSwatchPicker
                            id="mp-host-skin"
                            label="Your piece skin"
                            options={PIECE_SKIN_OPTIONS}
                            value={hostSide === 'w' ? whiteSkin : blackSkin}
                            onChange={(next) => {
                              if (hostSide === 'w') setWhiteSkin(next as PieceSkin);
                              else setBlackSkin(next as PieceSkin);
                            }}
                            compact
                          />
                        </div>

                        <div className="mp-collapsible">
                          <button
                            type="button"
                            className="mp-collapse-trigger"
                            aria-expanded={createSettingsOpen}
                            onClick={() => setCreateSettingsOpen((prev) => !prev)}
                          >
                            <span>Match Settings</span>
                            <span className="mp-collapse-caret" aria-hidden="true">
                              {createSettingsOpen ? '−' : '+'}
                            </span>
                          </button>
                          {createSettingsOpen && (
                            <div className="mp-collapse-body">{renderHostControls()}</div>
                          )}
                        </div>

                        <button
                          type="button"
                          id="btn-mp-create-online"
                          className="mp-primary-btn mp-full-btn"
                          disabled={onlineBusy}
                          onClick={handleCreateOnline}
                        >
                          {onlineBusy ? 'Creating Room…' : 'Create Private Room'}
                        </button>
                      </div>
                    )}

                    {onlineSubTab === 'join' && (
                      <div className="mp-step-body">
                        <div className="mp-field">
                          <label className="settings-label" htmlFor="mp-join-code">Room Code</label>
                          <input
                            id="mp-join-code"
                            type="text"
                            className="mp-input mp-code-input"
                            maxLength={6}
                            placeholder="XXXXXX"
                            autoComplete="off"
                            spellCheck={false}
                            value={joinCodeInput}
                            disabled={onlineBusy}
                            onChange={(e) => setJoinCodeInput(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))}
                          />
                        </div>

                        <div className="mp-field">
                          <span className="settings-label">Your Piece Skin</span>
                          <SkinSwatchPicker
                            id="mp-joiner-skin"
                            label="Your piece skin"
                            options={PIECE_SKIN_OPTIONS}
                            value={joinerSkin}
                            onChange={(next) => setJoinerSkin(next as PieceSkin)}
                            compact
                          />
                        </div>

                        <button
                          type="button"
                          id="btn-mp-join-online"
                          className="mp-primary-btn mp-full-btn"
                          disabled={onlineBusy || !joinCodeValid}
                          onClick={handleJoinOnline}
                        >
                          {onlineBusy ? 'Joining Room…' : 'Join / Reconnect'}
                        </button>
                      </div>
                    )}
                  </>
                )}

                {/* STEP 2: Room lobby (in room) */}
                {inOnlineMatch && onlineRoom && (
                  <div className="mp-step-body">
                    <div className="mp-room-card">
                      <div className="mp-room-code-block">
                        <div className="mp-eyebrow">Room Code</div>
                        <div className="mp-room-code-value" id="mp-active-room-code">{onlineRoom.code}</div>
                      </div>
                      <div className="mp-copy-row">
                        <button
                          type="button"
                          className="hud-btn mp-copy-btn"
                          onClick={() => copyText('code', onlineRoom.code, 'Room code copied!')}
                        >
                          {copiedField === 'code' ? 'Copied' : 'Copy Code'}
                        </button>
                        <button
                          type="button"
                          className="hud-btn mp-copy-btn"
                          onClick={() => copyText('link', inviteUrl, 'Invite link copied!')}
                        >
                          {copiedField === 'link' ? 'Copied' : 'Copy Link'}
                        </button>
                      </div>
                    </div>

                    <div className="mp-seats">
                      <div className="mp-seat-row">
                        <span className="side-glyph white" aria-hidden="true" />
                        <span className="mp-seat-side">White</span>
                        {onlineRoom.whiteUid ? (
                          <span className="mp-seat-name">
                            {onlineRoom.whiteName || 'Player'}
                            {onlineMyColor === 'w' && <span className="mp-you-tag">(You)</span>}
                          </span>
                        ) : (
                          <span className="mp-seat-waiting">
                            <span className="mp-waiting-dot" aria-hidden="true" />
                            Waiting for opponent…
                          </span>
                        )}
                      </div>
                      <div className="mp-seat-row">
                        <span className="side-glyph black" aria-hidden="true" />
                        <span className="mp-seat-side">Black</span>
                        {onlineRoom.blackUid ? (
                          <span className="mp-seat-name">
                            {onlineRoom.blackName || 'Player'}
                            {onlineMyColor === 'b' && <span className="mp-you-tag">(You)</span>}
                          </span>
                        ) : (
                          <span className="mp-seat-waiting">
                            <span className="mp-waiting-dot" aria-hidden="true" />
                            Waiting for opponent…
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="mp-status-line" role="status">{onlineStatusText}</div>

                    <div className="mp-field">
                      <span className="settings-label">Your Piece Skin</span>
                      <SkinSwatchPicker
                        id="mp-online-my-skin"
                        label="Your piece skin"
                        options={PIECE_SKIN_OPTIONS}
                        value={onlineMyColor === 'w' ? whiteSkin : blackSkin}
                        onChange={(next) => handleMyOnlineSkinChange(next as PieceSkin)}
                        compact
                      />
                    </div>

                    {canEditOnlineHostSettings && (
                      <div className="mp-collapsible">
                        <button
                          type="button"
                          className="mp-collapse-trigger"
                          aria-expanded={hostSettingsOpen}
                          onClick={() => setHostSettingsOpen((prev) => !prev)}
                        >
                          <span>Host Settings (before first move)</span>
                          <span className="mp-collapse-caret" aria-hidden="true">
                            {hostSettingsOpen ? '−' : '+'}
                          </span>
                        </button>
                        {hostSettingsOpen && (
                          <div className="mp-collapse-body">
                            {renderHostControls()}
                            <button
                              type="button"
                              className="hud-btn mp-full-btn"
                              disabled={onlineBusy}
                              onClick={handleUpdateOnlineHostSettings}
                            >
                              Apply Host Settings
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          {tab === 'online' && inOnlineMatch && onlineRoom && (
            <div className="mp-sticky-footer">
              <button type="button" className="hud-btn mp-danger-btn" onClick={handleLeave}>
                Leave
              </button>
              {onlineRoom.status === 'playing' && (
                <button type="button" className="hud-btn mp-danger-btn" onClick={handleResign}>
                  Resign
                </button>
              )}
              <button
                type="button"
                className="mp-primary-btn"
                disabled={!canRematchOnlineRoom(onlineRoom.status, onlineRoom.whiteUid, onlineRoom.blackUid)}
                onClick={handleRematch}
              >
                Rematch
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
