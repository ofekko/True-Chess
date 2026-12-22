import { useEffect, useRef, useState } from 'react';
import { initWizardChess } from './wizardChessEngine.js';
import SettingsMenu from './SettingsMenu';
import MultiplayerModal from './MultiplayerModal';
import { normalizeRoomCode } from './chess/multiplayerState';

export default function App() {
  const initializedRef = useRef(false);
  const [mobileSheetOpen, setMobileSheetOpen] = useState(false);
  const [moveLogCollapsed, setMoveLogCollapsed] = useState(false);
  const [inviteCode] = useState<string>(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      return normalizeRoomCode(params.get('room')) ?? '';
    } catch {
      return '';
    }
  });
  const [multiplayerOpen, setMultiplayerOpen] = useState(() => Boolean(inviteCode));

  useEffect(() => {
    if (initializedRef.current) return;
    initializedRef.current = true;
    initWizardChess();
  }, []);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMobileSheetOpen(false);
      }
    };
    const handleResize = () => {
      if (window.innerWidth > 768) {
        setMobileSheetOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('resize', handleResize);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('resize', handleResize);
    };
  }, []);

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

  return (
    <>
      <div id="loading-overlay">
        <div className="loader-title">Wizard Chess</div>
        <div className="loader-bar-wrap">
          <div className="loader-bar" id="loader-bar"></div>
        </div>
        <div id="loader-text">Summoning Sanctum Architecture &amp; Sculpted Pieces...</div>
      </div>

      <div id="canvas-container"></div>

      <button
        type="button"
        className="hud-btn mobile-only-restore-ui"
        id="btn-mobile-show-ui"
        onClick={handleRestoreUI}
        title="Show HUD Controls"
      >
        Show UI
      </button>

      <div id="hud-top">
        <div className="hud-group" id="hud-left">
          <div className="brand-pill">
            <SettingsMenu />
          </div>
          <div className="status-pill" id="status-pill">
            <span className="turn-dot" id="turn-dot"></span>
            <span id="turn-text">White to Move</span>
            <span className="mode-badge" id="mode-badge">Playing as White</span>
          </div>
          <div className="timer-pill" id="game-timer" aria-label="Game time" title="Elapsed game time">
            <span className="timer-label">Time</span>
            <span className="timer-value" id="game-timer-value">00:00</span>
          </div>
          <div className="dual-clock-wrap" id="dual-clock-wrap" hidden aria-label="Player clocks">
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

        <button
          type="button"
          className={`hud-btn mobile-controls-trigger ${mobileSheetOpen ? 'active' : ''}`}
          id="btn-mobile-controls"
          aria-expanded={mobileSheetOpen}
          aria-controls="hud-right"
          onClick={() => setMobileSheetOpen((prev) => !prev)}
        >
          {mobileSheetOpen ? 'Close' : 'Controls'}
        </button>

        <div
          className={`mobile-sheet-backdrop ${mobileSheetOpen ? 'open' : ''}`}
          onClick={(e) => {
            e.stopPropagation();
            setMobileSheetOpen(false);
          }}
          aria-hidden="true"
        ></div>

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
            <span className="mobile-sheet-title">Controls</span>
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
              Close ✕
            </button>
          </div>

          <div className="mobile-sheet-section-label">Game Actions</div>

          <button
            type="button"
            className="hud-btn"
            id="btn-multiplayer"
            title="Open Pass & Play and Online Private Room options"
            onClick={() => {
              setMobileSheetOpen(false);
              setMultiplayerOpen(true);
            }}
          >
            Multiplayer
          </button>
          <button
            className="hud-btn"
            id="btn-side-toggle"
            title="Switch between Playing as White and Playing as Black"
            onClick={() => setMobileSheetOpen(false)}
          >
            Play as Black
          </button>
          <button
            className="hud-btn"
            id="btn-ai-move"
            title="Let Stockfish AI make the next move immediately"
            onClick={() => setMobileSheetOpen(false)}
          >
            AI Move
          </button>
          <button
            className="hud-btn"
            id="btn-ai-game"
            aria-pressed="false"
            title="Watch Stockfish AI play a full game against itself"
            onClick={() => setMobileSheetOpen(false)}
          >
            AI Game
          </button>
          <button
            className="hud-btn"
            id="btn-revert"
            disabled
            title="Revert to previous move"
            onClick={() => setMobileSheetOpen(false)}
          >
            Revert to Previous Move
          </button>
          <button
            type="button"
            className="hud-btn mp-danger-btn"
            id="btn-resign"
            style={{ display: 'none' }}
            title="Resign the current multiplayer match"
            onClick={() => setMobileSheetOpen(false)}
          >
            Resign
          </button>
          <button
            type="button"
            className="hud-btn"
            id="btn-rematch"
            style={{ display: 'none' }}
            title="Start a rematch with the same match settings"
            onClick={() => setMobileSheetOpen(false)}
          >
            Rematch
          </button>
          <button
            type="button"
            className="hud-btn"
            id="btn-leave-multi"
            style={{ display: 'none' }}
            title="Leave multiplayer and return to single player"
            onClick={() => setMobileSheetOpen(false)}
          >
            Leave Match
          </button>
          <button
            className="hud-btn"
            id="btn-reset"
            title="Start a fresh game on the altar"
            onClick={() => setMobileSheetOpen(false)}
          >
            New Game
          </button>

          <div className="hud-divider" aria-hidden="true"></div>
          <div className="mobile-sheet-section-label">
            <span>Camera Views</span>
            <span className="mobile-sheet-section-sub">Tap active view to flip</span>
          </div>

          <button
            className="hud-btn active"
            id="btn-cam-player"
            title="Player Camera (Click again to flip White / Black view)"
          >
            Player Cam
          </button>
          <button
            className="hud-btn"
            id="btn-cam-top"
            title="Overhead Board View (Click again to flip White / Black orientation)"
          >
            Overhead
          </button>
          <button
            className="hud-btn"
            id="btn-cam-side"
            title="Side Profile View (Click again to switch East / West side)"
          >
            Side
          </button>
          <button
            className="hud-btn"
            id="btn-cam-wide"
            title="Wide Cathedral View (Click again to switch North Rose / South Narthex)"
          >
            Cathedral
          </button>

          <div className="hud-divider" aria-hidden="true"></div>
          <div className="mobile-sheet-section-label">Display &amp; Gestures</div>

          <button
            className="hud-btn"
            id="btn-hide-ui"
            title="Toggle HUD visibility (Shortcut: H)"
            onClick={() => setMobileSheetOpen(false)}
          >
            Hide UI [H]
          </button>

          <div className="mobile-sheet-hint">
            <strong>Touch:</strong> Tap Piece to Move &nbsp;•&nbsp; 1-Finger Drag: Orbit &nbsp;•&nbsp; 2-Finger Drag: Pan &nbsp;•&nbsp; Pinch: Zoom
          </div>
        </div>
      </div>

      <div id="ai-negotiation-banner" className="ai-negotiation-banner" role="status" aria-live="polite"></div>

      <aside
        id="move-history-panel"
        className={`move-log-panel ${moveLogCollapsed ? 'collapsed' : ''}`}
        aria-label="Move history log"
        onWheel={(e) => e.stopPropagation()}
        onPointerDown={(e) => e.stopPropagation()}
      >
        <div className="move-log-header">
          <div className="move-log-title-wrap">
            <span className="move-log-title">Move Log</span>
            <span id="move-history-count" className="move-log-count">0 moves</span>
          </div>
          <button
            type="button"
            id="btn-toggle-move-log"
            className="move-log-toggle"
            aria-expanded={!moveLogCollapsed}
            aria-controls="move-history-list"
            title={moveLogCollapsed ? 'Expand move log' : 'Collapse move log'}
            onClick={() => setMoveLogCollapsed((prev) => !prev)}
          >
            {moveLogCollapsed ? '+' : '−'}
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
      </aside>

      <div id="hud-bottom">
        <div className="hint-pill" id="controls-hint">
          <strong>Controls:</strong> Click Piece to Move &nbsp;•&nbsp; Left-Drag: Orbit &nbsp;•&nbsp; Right-Drag: Pan &nbsp;•&nbsp; Scroll: Dolly / Reset Zoom &nbsp;•&nbsp; Shift+Scroll: Zoom &nbsp;•&nbsp; WASD + Q/E: Fly (Shift: Fast) &nbsp;•&nbsp; 1-4: Views &nbsp;•&nbsp; H: Hide UI
        </div>
        <div className="hud-bottom-metrics" id="captured-group">
          <div className="captured-pill" id="captured-tray">Captured — White: 0 | Black: 0</div>
          <div className="material-pill adv-even" id="material-advantage">Material: Even</div>
        </div>
      </div>

      <div id="checkmate-overlay" role="status" aria-live="polite">
        <div className="checkmate-banner">
          <div className="checkmate-ornament">✦ &nbsp; Sanctum Judgment &nbsp; ✦</div>
          <div className="checkmate-crown" id="checkmate-crown">♔</div>
          <div className="checkmate-title" id="checkmate-title">Checkmate</div>
          <div className="checkmate-rule"></div>
          <div className="checkmate-subtitle" id="checkmate-subtitle">
            White Triumphs • The Black King Has Fallen
          </div>
          <div className="checkmate-actions">
            <button className="checkmate-btn" id="btn-checkmate-replay">
              Replay King Fall
            </button>
            <button className="checkmate-btn" id="btn-checkmate-newgame">
              New Game
            </button>
            <button className="checkmate-btn secondary" id="btn-checkmate-dismiss">
              Dismiss
            </button>
          </div>
        </div>
      </div>

      <MultiplayerModal
        open={multiplayerOpen}
        onClose={() => setMultiplayerOpen(false)}
        initialInviteCode={inviteCode}
      />
    </>
  );
}
