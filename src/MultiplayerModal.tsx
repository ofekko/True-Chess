import { useCallback, useEffect, useRef, useState } from 'react';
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

type ModalTab = 'local' | 'online';

const DISPLAY_NAME_STORAGE_KEY = 'truechess:displayName';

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
}: {
  open: boolean;
  onClose: () => void;
  initialInviteCode?: string;
}) {
  const [tab, setTab] = useState<ModalTab>(initialInviteCode ? 'online' : 'local');
  const [snapshot, setSnapshot] = useState<MultiplayerSnapshot | null>(null);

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
  // Online display name: saved custom name wins; otherwise pre-filled from the Google profile once known.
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
  const roomUnsubRef = useRef<Unsubscribe | null>(null);
  const movesUnsubRef = useRef<Unsubscribe | null>(null);
  const activeRoundRef = useRef<number>(-1);
  const activeRoomCodeRef = useRef<string | null>(null);
  const userRef = useRef<User | null>(null);

  useEffect(() => {
    userRef.current = user;
  }, [user]);

  useEffect(() => {
    if (initialInviteCode) {
      setTab('online');
      setJoinCodeInput(initialInviteCode);
    }
  }, [initialInviteCode]);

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
    if (inOnlineMatch) return; // Never drop an (anonymous) seat mid-room; leave the room first.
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

  const copyText = async (text: string, message: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setOnlineNotice(message);
    } catch {
      setOnlineNotice(text);
    }
  };

  const cinematicsActive = !disableAnimations && !disableCinematics;
  const inLocalMatch = snapshot?.gameMode === 'local';
  const inOnlineMatch = Boolean(onlineRoom && snapshot?.gameMode === 'multi');
  const isHost = Boolean(onlineRoom && user && onlineRoom.hostUid === user.uid);
  const canEditOnlineHostSettings = Boolean(isHost && onlineRoom && onlineRoom.moveSeq === 0 && onlineRoom.endReason === '');
  const inviteUrl = onlineRoom
    ? `${window.location.origin}${window.location.pathname}?room=${encodeURIComponent(onlineRoom.code)}`
    : '';

  const renderHostControls = () => (
    <>
      <div className="settings-section-label">Host Board &amp; Controls</div>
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
      <div className="settings-hint">
        Graphics options (particles, Optimize Lighting, motion blur) are chosen locally by each player in Settings.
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
            <span className="settings-hint">Skips capture duel camera; captured piece shatters cleanly.</span>
          </span>
        </label>

        <label
          className={`settings-toggle ${cinematicsActive ? '' : 'is-disabled'}`}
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
            <span className="settings-hint">Temporarily frames capture duels, then returns the camera.</span>
          </span>
        </label>
      </div>

      <div className="settings-section-label">Time Control (Per Player)</div>
      <div className="mp-field">
        <label className="settings-label" htmlFor="mp-time-preset">Preset</label>
        <select
          id="mp-time-preset"
          className="hud-select settings-select mp-full"
          value={presetId}
          onChange={(e) => handlePresetChange(e.target.value as TimeControlPresetId)}
        >
          {TIME_CONTROL_PRESETS.map((p) => (
            <option key={p.id} value={p.id}>{p.label}</option>
          ))}
          <option value="custom">Custom (Per Player)</option>
        </select>
      </div>

      {timeEnabled && (
        <div className="mp-grid-3">
          <div className="mp-field">
            <label className="settings-label" htmlFor="mp-white-min">White (min)</label>
            <input
              id="mp-white-min"
              type="number"
              min={0.25}
              max={180}
              step={0.5}
              className="mp-input"
              value={whiteMinutes}
              onChange={(e) => {
                setPresetId('custom');
                setWhiteMinutes(e.target.value);
              }}
            />
          </div>
          <div className="mp-field">
            <label className="settings-label" htmlFor="mp-black-min">Black (min)</label>
            <input
              id="mp-black-min"
              type="number"
              min={0.25}
              max={180}
              step={0.5}
              className="mp-input"
              value={blackMinutes}
              onChange={(e) => {
                setPresetId('custom');
                setBlackMinutes(e.target.value);
              }}
            />
          </div>
          <div className="mp-field">
            <label className="settings-label" htmlFor="mp-increment">Inc (sec)</label>
            <input
              id="mp-increment"
              type="number"
              min={0}
              max={180}
              step={1}
              className="mp-input"
              value={incrementSec}
              onChange={(e) => {
                setPresetId('custom');
                setIncrementSec(e.target.value);
              }}
            />
          </div>
        </div>
      )}
    </>
  );

  return (
    <div
      className="mp-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      onWheel={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div
        className="mp-dialog"
        id="multiplayer-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="mp-modal-title"
      >
        <div className="mp-header">
          <div>
            <div className="mp-eyebrow">Live &amp; Local Matches</div>
            <h2 className="mp-title" id="mp-modal-title">Multiplayer</h2>
          </div>
          <button
            type="button"
            className="settings-close"
            ref={closeBtnRef}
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
            Pass &amp; Play (Offline)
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
            Online Private Room
          </button>
        </div>

        <div className="mp-body">
          {tab === 'local' && (
            <div id="mp-panel-local" role="tabpanel" aria-labelledby="mp-tab-local" className="mp-panel">
              {inLocalMatch && (
                <div className="mp-active-banner">
                  <div>
                    <div className="mp-active-title">Pass &amp; Play Active</div>
                    <div className="mp-active-sub">No AI moves • Live skin changes apply right away</div>
                  </div>
                  <div className="mp-active-actions">
                    <button type="button" className="hud-btn" onClick={handleRematch}>
                      Rematch
                    </button>
                    <button type="button" className="hud-btn mp-danger-btn" onClick={handleLeave}>
                      Leave
                    </button>
                  </div>
                </div>
              )}

              <div className="settings-section-label">Player Piece Skins</div>
              <div className="mp-grid-2">
                <div className="mp-field">
                  <label className="settings-label" htmlFor="mp-white-skin">White Pieces</label>
                  <select
                    id="mp-white-skin"
                    className="hud-select settings-select mp-full"
                    value={whiteSkin}
                    onChange={(e) => handleLiveLocalSkinChange('w', e.target.value as PieceSkin)}
                  >
                    {PIECE_SKIN_OPTIONS.map((opt) => (
                      <option key={opt.id} value={opt.id}>{opt.label}</option>
                    ))}
                  </select>
                </div>
                <div className="mp-field">
                  <label className="settings-label" htmlFor="mp-black-skin">Black Pieces</label>
                  <select
                    id="mp-black-skin"
                    className="hud-select settings-select mp-full"
                    value={blackSkin}
                    onChange={(e) => handleLiveLocalSkinChange('b', e.target.value as PieceSkin)}
                  >
                    {PIECE_SKIN_OPTIONS.map((opt) => (
                      <option key={opt.id} value={opt.id}>{opt.label}</option>
                    ))}
                  </select>
                </div>
              </div>

              {renderHostControls()}

              <div className="mp-footer">
                <span className="settings-hint">Runs fully offline on this device. No AI moves.</span>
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
              {user && !user.isAnonymous ? (
                <div className="mp-auth-bar">
                  <div className="mp-auth-user">
                    <span className="mp-auth-dot" aria-hidden="true"></span>
                    <span>{user.displayName || user.email || 'Signed In'}</span>
                  </div>
                  {!inOnlineMatch && (
                    <button
                      type="button"
                      className="hud-btn mp-compact-btn"
                      disabled={authBusy}
                      onClick={handleSignOut}
                    >
                      Sign Out
                    </button>
                  )}
                </div>
              ) : (
                !inOnlineMatch && (
                  <div className="mp-auth-bar">
                    <div className="mp-auth-user">
                      <span>Playing as guest</span>
                    </div>
                    <button
                      type="button"
                      id="btn-mp-google-signin"
                      className="hud-btn mp-compact-btn"
                      disabled={authBusy || onlineBusy}
                      onClick={handleSignIn}
                    >
                      {authBusy ? 'Signing in...' : 'Sign in with Google (optional)'}
                    </button>
                  </div>
                )
              )}

              {!inOnlineMatch && (
                <div className="mp-field">
                  <label className="settings-label" htmlFor="mp-display-name">Display Name</label>
                  <input
                    id="mp-display-name"
                    type="text"
                    className="mp-input"
                    maxLength={MAX_DISPLAY_NAME_LENGTH}
                    placeholder="Guest"
                    autoComplete="nickname"
                    value={displayName}
                    disabled={onlineBusy}
                    onChange={(e) => handleDisplayNameChange(e.target.value)}
                  />
                </div>
              )}

              {onlineError && <div className="mp-feedback error" role="alert">{onlineError}</div>}
              {onlineNotice && <div className="mp-feedback notice" role="status">{onlineNotice}</div>}

              {inOnlineMatch && onlineRoom && (
                <>
                  <div className="mp-room-card">
                    <div className="mp-room-code-row">
                      <div>
                        <div className="mp-eyebrow">Private Room Code</div>
                        <div className="mp-room-code">{onlineRoom.code}</div>
                      </div>
                      <div className="mp-active-actions">
                        <button
                          type="button"
                          className="hud-btn mp-compact-btn"
                          onClick={() => copyText(onlineRoom.code, `Copied code ${onlineRoom.code}!`)}
                        >
                          Copy Code
                        </button>
                        <button
                          type="button"
                          className="hud-btn mp-compact-btn"
                          onClick={() => copyText(inviteUrl, 'Copied invite link!')}
                        >
                          Copy Link
                        </button>
                      </div>
                    </div>
                    <div className="mp-seats">
                      <div className="mp-seat">
                        <span className="mp-seat-color white">W</span>
                        <span>{onlineRoom.whiteName || 'Waiting for player...'}</span>
                      </div>
                      <div className="mp-seat">
                        <span className="mp-seat-color black">B</span>
                        <span>{onlineRoom.blackName || 'Waiting for player...'}</span>
                      </div>
                    </div>
                  </div>

                  <div className="mp-field">
                    <label className="settings-label" htmlFor="mp-my-online-skin">
                      Your Piece Skin ({onlineMyColor === 'w' ? 'White' : 'Black'})
                    </label>
                    <select
                      id="mp-my-online-skin"
                      className="hud-select settings-select mp-full"
                      value={onlineMyColor === 'w' ? whiteSkin : blackSkin}
                      onChange={(e) => handleMyOnlineSkinChange(e.target.value as PieceSkin)}
                    >
                      {PIECE_SKIN_OPTIONS.map((opt) => (
                        <option key={opt.id} value={opt.id}>{opt.label}</option>
                      ))}
                    </select>
                  </div>

                  {canEditOnlineHostSettings && (
                    <>
                      {renderHostControls()}
                      <button
                        type="button"
                        className="hud-btn"
                        disabled={onlineBusy}
                        onClick={handleUpdateOnlineHostSettings}
                      >
                        {onlineBusy ? 'Saving...' : 'Apply Host Settings'}
                      </button>
                    </>
                  )}

                  <div className="mp-footer">
                    <button
                      type="button"
                      className="hud-btn mp-danger-btn"
                      onClick={handleLeave}
                    >
                      Leave Room
                    </button>
                    {onlineRoom.status === 'playing' && (
                      <button
                        type="button"
                        className="hud-btn"
                        onClick={handleResign}
                      >
                        Resign
                      </button>
                    )}
                    <button
                      type="button"
                      className="mp-primary-btn"
                      disabled={!canRematchOnlineRoom(onlineRoom.status, onlineRoom.whiteUid, onlineRoom.blackUid)}
                      title={
                        onlineRoom.status === 'playing'
                          ? 'Finish or resign the current game before starting a rematch'
                          : undefined
                      }
                      onClick={handleRematch}
                    >
                      Rematch
                    </button>
                  </div>
                </>
              )}

              {!inOnlineMatch && (
                <>
                  <div className="settings-section-label">Join Existing Room</div>
                  <div className="mp-grid-2">
                    <div className="mp-field">
                      <label className="settings-label" htmlFor="mp-join-code">6-Char Room Code</label>
                      <input
                        id="mp-join-code"
                        type="text"
                        maxLength={6}
                        placeholder="K7Q2MX"
                        className="mp-input mp-code-input"
                        value={joinCodeInput}
                        onChange={(e) =>
                          setJoinCodeInput(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6))
                        }
                      />
                    </div>
                    <div className="mp-field">
                      <label className="settings-label" htmlFor="mp-join-skin">Your Piece Skin</label>
                      <select
                        id="mp-join-skin"
                        className="hud-select settings-select mp-full"
                        value={joinerSkin}
                        onChange={(e) => setJoinerSkin(e.target.value as PieceSkin)}
                      >
                        {PIECE_SKIN_OPTIONS.map((opt) => (
                          <option key={opt.id} value={opt.id}>{opt.label}</option>
                        ))}
                      </select>
                    </div>
                  </div>
                  <button
                    type="button"
                    id="btn-join-online-room"
                    className="hud-btn"
                    disabled={onlineBusy || authBusy || joinCodeInput.length !== 6}
                    onClick={handleJoinOnline}
                  >
                    {onlineBusy ? 'Connecting...' : 'Join / Reconnect'}
                  </button>

                  <div className="settings-section-label">Create Private Room (Host)</div>
                  <div className="mp-grid-2">
                    <div className="mp-field">
                      <label className="settings-label" htmlFor="mp-online-side">Your Side</label>
                      <select
                        id="mp-online-side"
                        className="hud-select settings-select mp-full"
                        value={hostSide}
                        onChange={(e) => setHostSide(e.target.value === 'b' ? 'b' : 'w')}
                      >
                        <option value="w">White</option>
                        <option value="b">Black</option>
                      </select>
                    </div>
                    <div className="mp-field">
                      <label className="settings-label" htmlFor="mp-online-host-skin">Your Piece Skin</label>
                      <select
                        id="mp-online-host-skin"
                        className="hud-select settings-select mp-full"
                        value={hostSide === 'w' ? whiteSkin : blackSkin}
                        onChange={(e) =>
                          hostSide === 'w'
                            ? setWhiteSkin(e.target.value as PieceSkin)
                            : setBlackSkin(e.target.value as PieceSkin)
                        }
                      >
                        {PIECE_SKIN_OPTIONS.map((opt) => (
                          <option key={opt.id} value={opt.id}>{opt.label}</option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {renderHostControls()}

                  <div className="mp-footer" style={{ justifyContent: 'flex-end' }}>
                    <button
                      type="button"
                      id="btn-create-online-room"
                      className="mp-primary-btn"
                      disabled={onlineBusy || authBusy}
                      onClick={handleCreateOnline}
                    >
                      {onlineBusy ? 'Creating...' : 'Create Private Room'}
                    </button>
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
