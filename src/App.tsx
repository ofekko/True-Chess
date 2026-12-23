import { useCallback, useEffect, useRef, useState } from 'react';
import { initWizardChess } from './wizardChessEngine.js';
import SettingsMenu from './SettingsMenu';
import MultiplayerModal, { type ModalTab } from './MultiplayerModal';
import { normalizeRoomCode } from './chess/multiplayerState';
import {
  parseCapturedTrayText,
  parseMaterialAdvantage,
  parseMoveCountBadge,
  resolveBottomSide,
  type HudGameMode,
  type HudSideColor,
} from './chess/hudStrips';
import { formatEval, type PieceType } from './chess/stockfishProtocol';
import type { DerivedCapturedState } from './chess/hudCaptured';
import {
  CapturedPiecesRow,
  CheckmateCrownSvg,
  ChessPieceSilhouette,
  DockKingCrest,
  EvalBar,
  EvalPanel,
  EvalSparkline,
  OgeeTip,
  OrnateFrame,
  OrnateSvgSprite,
  type EvalEventDetail,
} from './components/OrnateAssets';

interface MirroredClockState {
  visible: boolean;
  whiteText: string;
  blackText: string;
  whiteActive: boolean;
  whiteLow: boolean;
  whiteFlagged: boolean;
  blackActive: boolean;
  blackLow: boolean;
  blackFlagged: boolean;
}

interface MirroredHudState {
  capturedWhite: number;
  capturedBlack: number;
  capturedFallback: string | null;
  materialSide: 'w' | 'b' | 'even';
  materialValue: number;
  moveCount: number;
  revertDisabled: boolean;
  resignVisible: boolean;
  resignDisabled: boolean;
  clock: MirroredClockState;
}

const INITIAL_MIRRORED_HUD: MirroredHudState = {
  capturedWhite: 0,
  capturedBlack: 0,
  capturedFallback: null,
  materialSide: 'even',
  materialValue: 0,
  moveCount: 0,
  revertDisabled: true,
  resignVisible: false,
  resignDisabled: true,
  clock: {
    visible: false,
    whiteText: '10:00',
    blackText: '10:00',
    whiteActive: false,
    whiteLow: false,
    whiteFlagged: false,
    blackActive: false,
    blackLow: false,
    blackFlagged: false,
  },
};

const INITIAL_EVAL_STATE: EvalEventDetail = {
  current: null,
  history: [],
  positionFen: '',
  ply: 0,
};

const INITIAL_CAPTURED_STATE: DerivedCapturedState = {
  byWhite: [],
  byBlack: [],
  materialDiff: 0,
};

function readInitialEvalVisible(): boolean {
  try {
    const raw = window.localStorage.getItem('tc.evalVisible');
    if (raw === 'false') return false;
  } catch {
    // Ignore storage errors
  }
  return true;
}

function resolveCardIdentity(opts: {
  side: HudSideColor;
  gameMode: HudGameMode;
  playerColor: HudSideColor;
  aiSelfPlay: boolean;
}): { title: string; subtitle: string; isEngine: boolean } {
  const colorName = opts.side === 'w' ? 'White' : 'Black';
  if (opts.aiSelfPlay) {
    return { title: 'Stockfish', subtitle: `${colorName} · Engine`, isEngine: true };
  }
  if (opts.gameMode === 'local') {
    return { title: colorName, subtitle: 'Pass & Play', isEngine: false };
  }
  if (opts.gameMode === 'multi') {
    const isYou = opts.side === opts.playerColor;
    return {
      title: isYou ? 'You' : 'Opponent',
      subtitle: `${colorName} · Online`,
      isEngine: false,
    };
  }
  // Single player vs Stockfish
  const isYou = opts.side === opts.playerColor;
  return isYou
    ? { title: 'You', subtitle: `${colorName} · Player`, isEngine: false }
    : { title: 'Stockfish', subtitle: `${colorName} · Engine`, isEngine: true };
}

export default function App() {
  const initializedRef = useRef(false);
  const playLocalBtnRef = useRef<HTMLButtonElement>(null);

  const [inviteCode] = useState<string>(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      return normalizeRoomCode(params.get('room')) ?? '';
    } catch {
      return '';
    }
  });

  const [assetsLoaded, setAssetsLoaded] = useState(false);
  const [entryDismissed, setEntryDismissed] = useState(false);
  const [mobileSheetOpen, setMobileSheetOpen] = useState(false);
  const [camPopoverOpen, setCamPopoverOpen] = useState(false);
  const [evalPanelOpen, setEvalPanelOpen] = useState(false);
  const [evalBarVisible, setEvalBarVisible] = useState<boolean>(readInitialEvalVisible);
  const [moveLogCollapsed, setMoveLogCollapsed] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth <= 768 : false
  );
  const [multiplayerOpen, setMultiplayerOpen] = useState(() => Boolean(inviteCode));
  const [multiplayerRequestedTab, setMultiplayerRequestedTab] = useState<ModalTab | null>(
    inviteCode ? 'online' : null
  );

  // Mode & player strip orientation state
  const [gameMode, setGameMode] = useState<HudGameMode>('single');
  const [playerColor, setPlayerColor] = useState<HudSideColor>('w');
  const [aiSelfPlay, setAiSelfPlay] = useState(false);
  const [mirrored, setMirrored] = useState<MirroredHudState>(INITIAL_MIRRORED_HUD);
  const [evalState, setEvalState] = useState<EvalEventDetail>(INITIAL_EVAL_STATE);
  const [capturedState, setCapturedState] = useState<DerivedCapturedState>(INITIAL_CAPTURED_STATE);

  const dismissEntry = useCallback(() => {
    setEntryDismissed(true);
    document.getElementById('loading-overlay')?.classList.add('hidden');
  }, []);

  useEffect(() => {
    if (initializedRef.current) return;
    initializedRef.current = true;
    initWizardChess();
  }, []);

  // Listen for engine load completion to reveal entry actions (or auto-dismiss on ?room=)
  useEffect(() => {
    const onLoaded = () => {
      setAssetsLoaded(true);
      if (inviteCode) {
        dismissEntry();
      }
    };
    window.addEventListener('wizard-chess-loaded', onLoaded);
    return () => window.removeEventListener('wizard-chess-loaded', onLoaded);
  }, [inviteCode, dismissEntry]);

  // Listen for real Stockfish eval and per-piece captured events
  useEffect(() => {
    const onEval = (e: Event) => {
      const detail = (e as CustomEvent<EvalEventDetail>).detail;
      if (detail) setEvalState(detail);
    };
    const onCaptured = (e: Event) => {
      const detail = (e as CustomEvent<DerivedCapturedState>).detail;
      if (detail) setCapturedState(detail);
    };
    window.addEventListener('wizard-chess-eval', onEval);
    window.addEventListener('wizard-chess-captured', onCaptured);
    return () => {
      window.removeEventListener('wizard-chess-eval', onEval);
      window.removeEventListener('wizard-chess-captured', onCaptured);
    };
  }, []);

  // Track mode/side changes for player strips & orientation
  useEffect(() => {
    const syncFromDomAndSnapshot = (detail?: { gameMode?: HudGameMode; playerColor?: HudSideColor }) => {
      const nextMode: HudGameMode =
        detail?.gameMode ??
        ((document.body.dataset.gameMode as HudGameMode) || 'single');
      const nextColor: HudSideColor = detail?.playerColor === 'b' ? 'b' : 'w';
      const nextAiSelfPlay = document.body.dataset.aiSelfPlay === 'true';

      setGameMode(nextMode);
      setPlayerColor(nextColor);
      setAiSelfPlay(nextAiSelfPlay);
      document.body.dataset.bottomSide = resolveBottomSide(nextMode, nextColor, nextAiSelfPlay);
    };

    const onModeChange = (e: Event) => {
      const detail = (e as CustomEvent<{ gameMode?: HudGameMode; playerColor?: HudSideColor }>).detail;
      syncFromDomAndSnapshot(detail);
    };

    syncFromDomAndSnapshot();
    window.addEventListener('wizard-chess-mode-change', onModeChange);
    return () => window.removeEventListener('wizard-chess-mode-change', onModeChange);
  }, []);

  // Mirror engine-written DOM nodes (#captured-tray, #material-advantage, #dual-clock-wrap, #clock-*, #move-history-count, #btn-revert, #btn-resign)
  useEffect(() => {
    const readMirroredState = () => {
      const capturedEl = document.getElementById('captured-tray');
      const materialEl = document.getElementById('material-advantage');
      const wrapEl = document.getElementById('dual-clock-wrap');
      const whiteClockEl = document.getElementById('clock-white');
      const blackClockEl = document.getElementById('clock-black');
      const whiteValEl = document.getElementById('clock-white-value');
      const blackValEl = document.getElementById('clock-black-value');
      const moveCountEl = document.getElementById('move-history-count');
      const revertEl = document.getElementById('btn-revert') as HTMLButtonElement | null;
      const resignEl = document.getElementById('btn-resign') as HTMLButtonElement | null;

      const capturedRaw = capturedEl?.textContent?.trim() ?? '';
      const parsedCap = parseCapturedTrayText(capturedRaw);
      const parsedMat = parseMaterialAdvantage(materialEl?.textContent, materialEl?.classList);
      const moveCount = parseMoveCountBadge(moveCountEl?.textContent);

      const clockVisible = Boolean(wrapEl && !wrapEl.hidden);
      const resignVisible = Boolean(resignEl && resignEl.style.display !== 'none');

      setMirrored({
        capturedWhite: parsedCap?.white ?? 0,
        capturedBlack: parsedCap?.black ?? 0,
        capturedFallback: parsedCap ? null : capturedRaw || null,
        materialSide: parsedMat.side,
        materialValue: parsedMat.value,
        moveCount,
        revertDisabled: Boolean(revertEl?.disabled),
        resignVisible,
        resignDisabled: Boolean(resignEl?.disabled),
        clock: {
          visible: clockVisible,
          whiteText: whiteValEl?.textContent?.trim() || '10:00',
          blackText: blackValEl?.textContent?.trim() || '10:00',
          whiteActive: Boolean(whiteClockEl?.classList.contains('is-active')),
          whiteLow: Boolean(whiteClockEl?.classList.contains('is-low')),
          whiteFlagged: Boolean(whiteClockEl?.classList.contains('is-flagged')),
          blackActive: Boolean(blackClockEl?.classList.contains('is-active')),
          blackLow: Boolean(blackClockEl?.classList.contains('is-low')),
          blackFlagged: Boolean(blackClockEl?.classList.contains('is-flagged')),
        },
      });
    };

    readMirroredState();

    const observer = new MutationObserver(readMirroredState);
    const observedIds = [
      'captured-tray',
      'material-advantage',
      'dual-clock-wrap',
      'clock-white',
      'clock-black',
      'clock-white-value',
      'clock-black-value',
      'move-history-count',
      'btn-revert',
      'btn-resign',
    ];
    for (const id of observedIds) {
      const el = document.getElementById(id);
      if (el) {
        observer.observe(el, {
          attributes: true,
          attributeFilter: ['class', 'hidden', 'style', 'disabled'],
          childList: true,
          characterData: true,
          subtree: true,
        });
      }
    }

    return () => observer.disconnect();
  }, []);

  // Keyboard & resize listeners for sheets and popovers
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMobileSheetOpen(false);
        setCamPopoverOpen(false);
        setEvalPanelOpen(false);
      }
    };
    const handleResize = () => {
      if (window.innerWidth > 768) {
        setMobileSheetOpen(false);
        setCamPopoverOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('resize', handleResize);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('resize', handleResize);
    };
  }, []);

  // Close mobile Cam popover on outside tap
  useEffect(() => {
    if (!camPopoverOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target?.closest('#hud-camera-group') ||
        target?.closest('#btn-dock-cam')
      ) {
        return;
      }
      setCamPopoverOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [camPopoverOpen]);

  // Close desktop Eval popover on outside click
  useEffect(() => {
    if (!evalPanelOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('#eval-panel') || target?.closest('#btn-eval-toggle')) {
        return;
      }
      setEvalPanelOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [evalPanelOpen]);

  const toggleEvalBarVisible = () => {
    setEvalBarVisible((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem('tc.evalVisible', String(next));
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  };

  const handleRestoreUI = () => {
    const win = window as unknown as { wizardChess?: { toggleUI?: (force?: boolean) => void } };
    if (win.wizardChess?.toggleUI) {
      win.wizardChess.toggleUI(false);
    } else {
      document.body.classList.remove('cinematic-ui-hidden');
      const btnHide = document.getElementById('btn-hide-ui');
      if (btnHide) btnHide.textContent = 'Hide UI [H]';
    }
  };

  const handleEntryPlayLocal = () => {
    dismissEntry();
  };

  const handleEntryPlayOnline = () => {
    dismissEntry();
    setMultiplayerRequestedTab('online');
    setMultiplayerOpen(true);
  };

  const handleEntryWatchAI = () => {
    dismissEntry();
    document.getElementById('btn-ai-game')?.click();
  };

  const bottomSide = resolveBottomSide(gameMode, playerColor, aiSelfPlay);
  const topSide: HudSideColor = bottomSide === 'w' ? 'b' : 'w';

  const evalScoreText = formatEval(evalState.current);
  const hasEvalScore = Boolean(evalState.current);

  const renderPlayerCard = (side: HudSideColor, isTop: boolean) => {
    const isWhite = side === 'w';
    const identity = resolveCardIdentity({ side, gameMode, playerColor, aiSelfPlay });
    const capturedPieces: PieceType[] = isWhite ? capturedState.byWhite : capturedState.byBlack;
    const victimColor: HudSideColor = isWhite ? 'b' : 'w';
    const fallbackCount = isWhite ? mirrored.capturedWhite : mirrored.capturedBlack;
    const materialLead =
      capturedState.materialDiff !== 0
        ? isWhite && capturedState.materialDiff > 0
          ? capturedState.materialDiff
          : !isWhite && capturedState.materialDiff < 0
            ? Math.abs(capturedState.materialDiff)
            : 0
        : mirrored.materialSide === side && mirrored.materialValue > 0
          ? mirrored.materialValue
          : 0;

    const clockText = isWhite ? mirrored.clock.whiteText : mirrored.clock.blackText;
    const clockActive = isWhite ? mirrored.clock.whiteActive : mirrored.clock.blackActive;
    const clockLow = isWhite ? mirrored.clock.whiteLow : mirrored.clock.blackLow;
    const clockFlagged = isWhite ? mirrored.clock.whiteFlagged : mirrored.clock.blackFlagged;

    const ariaLabel = isTop
      ? `${identity.title}, ${identity.subtitle}, evaluation ${evalScoreText}`
      : `${identity.title}, ${identity.subtitle}`;

    return (
      <div
        className={`plate-elev player-strip-wrap ${isTop ? 'is-top-card' : 'is-bottom-card'}`}
        id={isTop ? 'strip-top' : 'strip-bottom'}
        aria-label={ariaLabel}
      >
        <div
          className={`player-medallion ${isWhite ? 'is-white-side' : 'is-black-side'}`}
          aria-hidden="true"
        >
          <ChessPieceSilhouette
            piece={identity.isEngine ? 'knight' : 'king'}
            tone={isWhite ? 'ivory' : 'obsidian'}
            size={28}
          />
        </div>
        <div className="player-strip ornate">
          <OrnateFrame />
          {isTop && <OgeeTip side="right" />}
          <div
            className={`player-strip-inner ${isWhite ? 'side-white' : 'side-black'}`}
            id={isWhite ? 'side-white' : 'side-black'}
          >
            <div className="strip-identity">
              <div className="strip-name-row">
                <span className="strip-name">{identity.title}</span>
                <CapturedPiecesRow
                  pieces={capturedPieces}
                  victimColor={victimColor}
                  materialLead={materialLead}
                  fallbackCount={fallbackCount}
                />
              </div>
              <span className="strip-subtitle">{identity.subtitle}</span>
            </div>

            {isTop && (
              <>
                <span className="strip-bronze-divider" aria-hidden="true" />
                <div className="strip-eval-block">
                  <EvalSparkline history={evalState.history} variant="mini" />
                  <span className={`strip-eval-score ${hasEvalScore ? '' : 'is-unknown'}`}>
                    {evalScoreText}
                  </span>
                </div>
              </>
            )}

            {mirrored.clock.visible && (
              <span
                className={
                  'strip-clock' +
                  (clockActive ? ' is-active' : '') +
                  (clockLow ? ' is-low' : '') +
                  (clockFlagged ? ' is-flagged' : '')
                }
                aria-label={`${isWhite ? 'White' : 'Black'} clock ${clockText}`}
              >
                {clockText}
              </span>
            )}
          </div>
        </div>
      </div>
    );
  };

  return (
    <>
      <OrnateSvgSprite />

      {/* Entry / Loading Overlay */}
      <div id="loading-overlay" className={entryDismissed ? 'hidden' : assetsLoaded ? 'loaded' : ''}>
        <div className="entry-card ornate plate-elev">
          <OrnateFrame />
          <div className="loader-title">Wizard Chess</div>
          <div className="entry-progress-block">
            <div className="loader-bar-wrap">
              <div className="loader-bar" id="loader-bar"></div>
            </div>
            <div id="loader-text">Summoning Sanctum Architecture &amp; Sculpted Pieces...</div>
          </div>
          <div className="entry-actions" aria-hidden={!assetsLoaded || entryDismissed}>
            <div className="plate-focus-wrap entry-btn-wrap">
              <button
                ref={playLocalBtnRef}
                type="button"
                id="btn-entry-play-local"
                className="entry-btn entry-btn-primary"
                onClick={handleEntryPlayLocal}
              >
                Play Local
              </button>
            </div>
            <div className="plate-focus-wrap entry-btn-wrap">
              <button
                type="button"
                id="btn-entry-play-online"
                className="entry-btn"
                onClick={handleEntryPlayOnline}
              >
                Play Online
              </button>
            </div>
            <div className="plate-focus-wrap entry-btn-wrap">
              <button
                type="button"
                id="btn-entry-watch-ai"
                className="entry-btn"
                onClick={handleEntryWatchAI}
              >
                Watch AI
              </button>
            </div>
            <p className="entry-caption">Local play vs Stockfish · Pass &amp; Play in Multiplayer</p>
          </div>
        </div>
      </div>

      <div id="canvas-container"></div>

      {/* Mobile Show UI restore chip */}
      <button
        type="button"
        className="hud-btn mobile-only-restore-ui"
        id="btn-mobile-show-ui"
        onClick={handleRestoreUI}
        title="Show HUD Controls"
      >
        Show UI
      </button>

      {/* Top Band: Settings Medallion + Opponent Card + Turn Chip + Top-Right Eval Toggle */}
      <div id="hud-top">
        <div className="hud-group" id="hud-left">
          <div className="brand-pill">
            <SettingsMenu />
          </div>

          <div className="hud-top-center">
            {renderPlayerCard(topSide, true)}

            <div className="turn-chip-elev">
              <div className="status-pill ornate" id="status-pill">
                <OrnateFrame />
                <OgeeTip side="left" />
                <OgeeTip side="right" />
                <span className="turn-dot" id="turn-dot"></span>
                <span id="turn-text">White to Move</span>
                <span className="turn-chip-divider" aria-hidden="true" />
                <span className="mode-badge" id="mode-badge">Playing as White</span>
                <span className="timer-pill" id="game-timer" aria-label="Game time" title="Elapsed game time">
                  <span className="turn-chip-divider" aria-hidden="true" />
                  <span className="timer-value" id="game-timer-value">00:00</span>
                </span>
              </div>
            </div>
          </div>

          {/* Top-right circular bronze icon cluster: Eval / Sparkline card toggle */}
          <div className="icon-cluster">
            <div className="plate-focus-wrap icon-btn-wrap">
              <button
                type="button"
                id="btn-eval-toggle"
                className={`icon-medallion-btn ${evalPanelOpen ? 'active' : ''}`}
                aria-label="Engine Evaluation"
                title="Engine Evaluation"
                aria-pressed={evalPanelOpen}
                aria-controls="eval-panel"
                onClick={() => setEvalPanelOpen((prev) => !prev)}
              >
                <svg
                  viewBox="0 0 24 24"
                  width="20"
                  height="20"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                  focusable="false"
                >
                  <line x1="6" y1="18" x2="6" y2="12" />
                  <line x1="12" y1="18" x2="12" y2="7" />
                  <line x1="18" y1="18" x2="18" y2="10" />
                  <line x1="4" y1="19.5" x2="20" y2="19.5" />
                </svg>
              </button>
            </div>
          </div>

          {/* Authoritative engine clock data source (mirrored into player strips via MutationObserver) */}
          <div className="sr-data-source dual-clock-wrap" id="dual-clock-wrap" hidden aria-hidden="true">
            <div className="player-clock white" id="clock-white">
              <span className="player-clock-label">W</span>
              <span className="player-clock-value" id="clock-white-value">10:00</span>
            </div>
            <div className="player-clock black" id="clock-black">
              <span className="player-clock-label">B</span>
              <span className="player-clock-value" id="clock-black-value">10:00</span>
            </div>
          </div>
        </div>

        {/* Backdrop for Mobile More Sheet */}
        <div
          className={`mobile-sheet-backdrop ${mobileSheetOpen ? 'open' : ''}`}
          onClick={(e) => {
            e.stopPropagation();
            setMobileSheetOpen(false);
          }}
          aria-hidden="true"
        />

        {/* Desktop Left Rail & Bottom-Left Actions / Mobile More Sheet */}
        <div
          className={`hud-group ${mobileSheetOpen ? 'mobile-sheet-open' : ''}`}
          id="hud-right"
        >
          <div
            className="mobile-sheet-handle-wrap"
            onClick={(e) => {
              e.stopPropagation();
              setMobileSheetOpen(false);
            }}
            aria-hidden="true"
          >
            <div className="mobile-sheet-handle"></div>
          </div>

          <div className="mobile-sheet-header">
            <span className="mobile-sheet-title">More Controls</span>
            <button
              type="button"
              className="mobile-sheet-close"
              id="btn-mobile-sheet-close"
              onClick={(e) => {
                e.stopPropagation();
                setMobileSheetOpen(false);
              }}
              aria-label="Close Controls"
            >
              ✕
            </button>
          </div>

          <div className="hud-left-rail">
            <div className="plate-focus-wrap">
              <button
                type="button"
                className="hud-btn"
                id="btn-multiplayer"
                title="Open Pass & Play and Online Private Rooms"
                onClick={() => {
                  setMobileSheetOpen(false);
                  setMultiplayerRequestedTab(null);
                  setMultiplayerOpen(true);
                }}
              >
                Multiplayer
              </button>
            </div>
            <div className="plate-focus-wrap">
              <button
                type="button"
                className="hud-btn"
                id="btn-ai-move"
                title="Ask Stockfish to play the current turn immediately"
                onClick={() => setMobileSheetOpen(false)}
              >
                AI Move
              </button>
            </div>
            <div className="plate-focus-wrap">
              <button
                type="button"
                className="hud-btn"
                id="btn-ai-game"
                title="Toggle AI vs AI Automated Match"
                onClick={() => setMobileSheetOpen(false)}
              >
                AI Game
              </button>
            </div>
            <div className="plate-focus-wrap">
              <button
                type="button"
                className="hud-btn"
                id="btn-side-toggle"
                title="Switch White / Black Player Side"
                onClick={() => setMobileSheetOpen(false)}
              >
                Play as Black
              </button>
            </div>
          </div>

          <div className="hud-bottom-actions">
            <div className="plate-focus-wrap">
              <button
                type="button"
                className="hud-btn hud-btn-action"
                id="btn-revert"
                title="Revert Previous Move"
                aria-label="Undo previous move"
                disabled
                onClick={() => setMobileSheetOpen(false)}
              >
                Undo
              </button>
            </div>
            <div className="plate-focus-wrap">
              <button
                type="button"
                className="hud-btn hud-btn-action"
                id="btn-reset"
                title="Reset Board"
                aria-label="Reset board"
                onClick={() => setMobileSheetOpen(false)}
              >
                Reset
              </button>
            </div>
            <div className="plate-focus-wrap">
              <button
                type="button"
                className="hud-btn danger"
                id="btn-resign"
                title="Resign current match"
                style={{ display: 'none' }}
                onClick={() => setMobileSheetOpen(false)}
              >
                Resign
              </button>
            </div>
            <div className="plate-focus-wrap">
              <button
                type="button"
                className="hud-btn primary"
                id="btn-rematch"
                title="Start a rematch in this match"
                style={{ display: 'none' }}
                onClick={() => setMobileSheetOpen(false)}
              >
                Rematch
              </button>
            </div>
            <div className="plate-focus-wrap">
              <button
                type="button"
                className="hud-btn danger"
                id="btn-leave-multi"
                title="Leave Multiplayer Match"
                style={{ display: 'none' }}
                onClick={() => setMobileSheetOpen(false)}
              >
                Leave Match
              </button>
            </div>
          </div>

          <div className="hud-hide-ui-slot">
            <div className="plate-focus-wrap">
              <button
                type="button"
                className="hud-btn"
                id="btn-hide-ui"
                title="Toggle Cinematic Fullscreen (H)"
                onClick={() => setMobileSheetOpen(false)}
              >
                Hide UI [H]
              </button>
            </div>
          </div>

          {/* Mobile inline Eval Bar visibility toggle inside More sheet */}
          <div className="mobile-more-eval-row">
            <button
              type="button"
              className={`hud-btn ${evalBarVisible ? 'active' : ''}`}
              aria-pressed={evalBarVisible}
              onClick={toggleEvalBarVisible}
            >
              {evalBarVisible ? 'Hide Eval Bar' : 'Show Eval Bar'}
            </button>
          </div>
        </div>
      </div>

      {/* Expanded Engine Evaluation Popover (anchored top-right under Eval toggle) */}
      {evalPanelOpen && (
        <EvalPanel
          evalState={evalState}
          byWhite={capturedState.byWhite}
          byBlack={capturedState.byBlack}
          topSide={topSide}
          onClose={() => setEvalPanelOpen(false)}
        />
      )}

      {/* Vertical Stockfish Evaluation Bar */}
      <EvalBar
        evalState={evalState}
        bottomSide={bottomSide}
        visible={evalBarVisible}
      />

      {/* Camera Segmented Group (Desktop bottom-right / Mobile popover above Camera slot) */}
      <div
        className={`hud-camera-group ${camPopoverOpen ? 'mobile-cam-open' : ''}`}
        id="hud-camera-group"
        role="group"
        aria-label="Camera views"
      >
        <div className="cam-group-inner ornate">
          <OrnateFrame />
          <button
            type="button"
            className="hud-btn cam-seg-btn active"
            id="btn-cam-player"
            title="Player Camera (Click again to flip White / Black view)"
            onClick={() => setCamPopoverOpen(false)}
          >
            Player
          </button>
          <button
            type="button"
            className="hud-btn cam-seg-btn"
            id="btn-cam-top"
            title="Overhead Board View (Click again to flip White / Black orientation)"
            onClick={() => setCamPopoverOpen(false)}
          >
            Overhead
          </button>
          <button
            type="button"
            className="hud-btn cam-seg-btn"
            id="btn-cam-side"
            title="Side Profile View (Click again to switch East / West side)"
            onClick={() => setCamPopoverOpen(false)}
          >
            Side
          </button>
          <button
            type="button"
            className="hud-btn cam-seg-btn"
            id="btn-cam-wide"
            title="Wide Cathedral View (Click again to switch North Rose / South Narthex)"
            onClick={() => setCamPopoverOpen(false)}
          >
            Cathedral
          </button>
        </div>
      </div>

      {/* AI Negotiation Banner */}
      <div id="ai-negotiation-banner" className="ai-negotiation-banner" role="status" aria-live="polite"></div>

      {/* Move History: Desktop right drawer / Mobile bottom sheet */}
      <aside
        id="move-history-panel"
        className={`move-log-panel ${moveLogCollapsed ? 'collapsed' : ''}`}
        aria-label="Move history log"
        onWheel={(e) => e.stopPropagation()}
        onPointerDown={(e) => e.stopPropagation()}
      >
        <div className="move-log-surface ornate">
          <OrnateFrame />
          <div className="move-log-header">
            <div className="move-log-title-wrap">
              <span className="move-log-title">Move History</span>
              <span id="move-history-count" className="move-log-count">0 moves</span>
            </div>
            <button
              type="button"
              id="btn-toggle-move-log"
              className="move-log-toggle"
              aria-expanded={!moveLogCollapsed}
              aria-controls="move-history-list"
              title={moveLogCollapsed ? 'Expand move history' : 'Collapse move history'}
              onClick={() => setMoveLogCollapsed((prev) => !prev)}
            >
              <svg
                viewBox="0 0 16 16"
                width="14"
                height="14"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
                className={`move-log-chevron ${moveLogCollapsed ? 'is-collapsed' : ''}`}
                aria-hidden="true"
                focusable="false"
              >
                <polyline points="4 10 8 6 12 10" />
              </svg>
            </button>
          </div>
          <div
            id="move-history-list"
            className="move-log-list"
            role="log"
            aria-live="polite"
            aria-label="Completed chess moves"
            hidden={moveLogCollapsed}
          >
            <div className="move-log-empty">No completed moves yet</div>
          </div>
        </div>
      </aside>

      {/* Bottom Player Card ("You") */}
      {renderPlayerCard(bottomSide, false)}

      {/* Mobile Thumb Dock (<= 768px) with Arched Shoulders + King Crest */}
      <nav id="mobile-thumb-dock" className="mobile-thumb-dock" aria-label="Game controls">
        <DockKingCrest />
        <div className="mobile-dock-inner ornate">
          <OrnateFrame />
          <OgeeTip side="left" />
          <OgeeTip side="right" />
          <button
            type="button"
            className={`dock-slot ${!moveLogCollapsed ? 'active' : ''}`}
            aria-expanded={!moveLogCollapsed}
            aria-controls="move-history-panel"
            onClick={() => {
              setMobileSheetOpen(false);
              setCamPopoverOpen(false);
              setEvalPanelOpen(false);
              setMoveLogCollapsed((prev) => !prev);
            }}
          >
            <span className="dock-icon-wrap" aria-hidden="true">
              <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                <path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" />
              </svg>
              {mirrored.moveCount > 0 && <span className="dock-badge">{mirrored.moveCount}</span>}
            </span>
            <span className="dock-label">Moves</span>
          </button>

          {mirrored.resignVisible ? (
            <button
              type="button"
              className="dock-slot dock-slot-danger"
              disabled={mirrored.resignDisabled}
              onClick={() => document.getElementById('btn-resign')?.click()}
            >
              <span className="dock-icon-wrap" aria-hidden="true">
                <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z" />
                  <line x1="4" y1="22" x2="4" y2="15" />
                </svg>
              </span>
              <span className="dock-label">Resign</span>
            </button>
          ) : (
            <button
              type="button"
              className="dock-slot"
              disabled={mirrored.revertDisabled}
              onClick={() => document.getElementById('btn-revert')?.click()}
            >
              <span className="dock-icon-wrap" aria-hidden="true">
                <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                  <polyline points="9 14 4 9 9 4" />
                  <path d="M20 20v-7a4 4 0 0 0-4-4H4" />
                </svg>
              </span>
              <span className="dock-label">Undo</span>
            </button>
          )}

          <button
            type="button"
            className={`dock-slot ${mobileSheetOpen ? 'active' : ''}`}
            id="btn-mobile-controls"
            aria-expanded={mobileSheetOpen}
            aria-controls="hud-right"
            onClick={() => {
              setCamPopoverOpen(false);
              setMoveLogCollapsed(true);
              setEvalPanelOpen(false);
              setMobileSheetOpen((prev) => !prev);
            }}
          >
            <span className="dock-icon-wrap" aria-hidden="true">
              <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="5" cy="12" r="1.5" />
                <circle cx="12" cy="12" r="1.5" />
                <circle cx="19" cy="12" r="1.5" />
              </svg>
            </span>
            <span className="dock-label">More</span>
          </button>

          <button
            type="button"
            id="btn-dock-cam"
            className={`dock-slot ${camPopoverOpen ? 'active' : ''}`}
            aria-expanded={camPopoverOpen}
            aria-controls="hud-camera-group"
            onClick={() => {
              setMobileSheetOpen(false);
              setMoveLogCollapsed(true);
              setEvalPanelOpen(false);
              setCamPopoverOpen((prev) => !prev);
            }}
          >
            <span className="dock-icon-wrap" aria-hidden="true">
              <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" />
                <circle cx="12" cy="13" r="4" />
              </svg>
            </span>
            <span className="dock-label">Camera</span>
          </button>
        </div>
      </nav>

      {/* Bottom Controls Hint + Hidden Authoritative Captured/Material Data Sources */}
      <div id="hud-bottom">
        <div className="hint-pill" id="controls-hint">
          Click Piece to Move · Left-Drag: Orbit · Right-Drag: Pan · Scroll: Dolly · WASD: Fly · 1–4: Views · H: Hide UI
        </div>
        <div className="sr-data-source hud-bottom-metrics" id="captured-group" aria-hidden="true">
          <div className="captured-pill" id="captured-tray">Captured — White: 0 | Black: 0</div>
          <div className="material-pill adv-even" id="material-advantage">Material: Even</div>
        </div>
      </div>

      {/* Verdict Card */}
      <div id="checkmate-overlay" role="status" aria-live="polite">
        <div className="checkmate-banner-elev">
          <div className="checkmate-banner engraved-panel ornate">
            <OrnateFrame />
            <div className="checkmate-ornament">Sanctum Judgment</div>
            <div className="checkmate-crown" id="checkmate-crown">
              <CheckmateCrownSvg />
            </div>
            <div className="checkmate-title" id="checkmate-title">Checkmate</div>
            <div className="checkmate-rule" aria-hidden="true"></div>
            <div className="checkmate-subtitle" id="checkmate-subtitle">
              White Triumphs · The Black King Has Fallen
            </div>
            <div className="checkmate-actions">
              <div className="plate-focus-wrap checkmate-action-primary">
                <button type="button" className="checkmate-btn primary" id="btn-checkmate-newgame">
                  New Game
                </button>
              </div>
              <div className="plate-focus-wrap">
                <button type="button" className="checkmate-btn" id="btn-checkmate-replay">
                  Replay King Fall
                </button>
              </div>
              <button type="button" className="checkmate-btn tertiary" id="btn-checkmate-dismiss">
                Dismiss
              </button>
            </div>
          </div>
        </div>
      </div>

      <MultiplayerModal
        open={multiplayerOpen}
        onClose={() => {
          setMultiplayerOpen(false);
          setMultiplayerRequestedTab(null);
        }}
        initialInviteCode={inviteCode}
        requestedTab={multiplayerRequestedTab}
      />
    </>
  );
}
