import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import {
  BOARD_SKIN_OPTIONS,
  DIFFICULTY_LEVEL_OPTIONS,
  MOTION_BLUR_INTENSITY_STEP,
  PARTICLE_EFFECTS_OPTIONS,
  PIECE_SKIN_OPTIONS,
  gameSettings,
  resolveCapturePresentation,
  type SideColor,
} from './settings/gameSettings';
import { uiParticles } from './particles/uiOverlay';

function useGameSettings() {
  return useSyncExternalStore(gameSettings.subscribe, gameSettings.get, gameSettings.get);
}

function LevelSelect({ color, label, value }: { color: SideColor; label: string; value: string }) {
  const id = color === 'w' ? 'settings-ai-level-white' : 'settings-ai-level-black';
  return (
    <div className="settings-row">
      <label className="settings-label" htmlFor={id}>
        {label}
      </label>
      <select
        className="hud-select settings-select"
        id={id}
        value={value}
        onChange={(e) => gameSettings.setAiLevel(color, e.target.value)}
      >
        {DIFFICULTY_LEVEL_OPTIONS.map((opt) => (
          <option key={opt.id} value={opt.id}>
            {opt.label}
          </option>
        ))}
      </select>
    </div>
  );
}

export default function SettingsMenu() {
  const settings = useGameSettings();
  const cinematicsActive = resolveCapturePresentation(settings).duel;
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const lastPanelRect = useRef<DOMRect | null>(null);

  // Sparse particles converge on the panel edge as it opens and dissolve off it as it closes
  useLayoutEffect(() => {
    if (open && panelRef.current) {
      lastPanelRect.current = panelRef.current.getBoundingClientRect();
      uiParticles.panelTransition(lastPanelRect.current, 'in');
    } else if (!open && lastPanelRect.current) {
      uiParticles.panelTransition(lastPanelRect.current, 'out');
      lastPanelRect.current = null;
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        buttonRef.current?.focus();
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  return (
    <div className="settings-wrap" ref={wrapRef}>
      <button
        type="button"
        className={`settings-btn ${open ? 'active' : ''}`}
        id="btn-settings"
        ref={buttonRef}
        aria-label="Settings"
        title="Settings"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls="settings-panel"
        onClick={() => setOpen((prev) => !prev)}
      >
        <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
          <circle cx="12" cy="12" r="3.2" />
          <path d="M19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.7 1.7 0 0 0-1.87-.34 1.7 1.7 0 0 0-1.03 1.56V21a2 2 0 1 1-4 0v-.09a1.7 1.7 0 0 0-1.11-1.56 1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.7 1.7 0 0 0 .34-1.87 1.7 1.7 0 0 0-1.56-1.03H3a2 2 0 1 1 0-4h.09a1.7 1.7 0 0 0 1.56-1.11 1.7 1.7 0 0 0-.34-1.87l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.7 1.7 0 0 0 1.87.34h.01A1.7 1.7 0 0 0 10 3.09V3a2 2 0 1 1 4 0v.09a1.7 1.7 0 0 0 1.03 1.56 1.7 1.7 0 0 0 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.7 1.7 0 0 0-.34 1.87v.01A1.7 1.7 0 0 0 20.91 10H21a2 2 0 1 1 0 4h-.09a1.7 1.7 0 0 0-1.56 1.03z" />
        </svg>
      </button>

      {open && (
        <div
          className="settings-panel"
          id="settings-panel"
          ref={panelRef}
          role="dialog"
          aria-label="Settings"
          data-settings-panel
        >
          <div className="settings-header">
            <span className="settings-title">Settings</span>
            <button
              type="button"
              className="settings-close"
              aria-label="Close settings"
              onClick={() => {
                setOpen(false);
                buttonRef.current?.focus();
              }}
            >
              ✕
            </button>
          </div>

          <div className="settings-section-label">Motion</div>
          <label className="settings-toggle" htmlFor="settings-disable-animations">
            <input
              type="checkbox"
              role="switch"
              id="settings-disable-animations"
              checked={settings.disablePieceAnimations}
              onChange={(e) => gameSettings.setDisablePieceAnimations(e.target.checked)}
            />
            <span className="settings-toggle-text">
              <span className="settings-label">Disable piece animations</span>
              <span className="settings-hint">
                Pieces move straight to their square with no travel, lean, turning or bump reactions.
              </span>
            </span>
          </label>

          <div className="settings-row">
            <label className="settings-label" htmlFor="settings-particle-effects">
              Particle effects
            </label>
            <select
              className="hud-select settings-select"
              id="settings-particle-effects"
              value={settings.particleEffects}
              onChange={(e) => gameSettings.setParticleEffects(e.target.value)}
            >
              {PARTICLE_EFFECTS_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
          <div className="settings-hint">
            Fine marble dust and glimmers on moves, captures and controls. Subtle is sparser. Board effects are off while piece animations are disabled, and a reduced-motion preference keeps only capture, landing and settle dust.
          </div>

          <div className="settings-section-label">Captures</div>
          <label className="settings-toggle" htmlFor="settings-disable-cinematics">
            <input
              type="checkbox"
              role="switch"
              id="settings-disable-cinematics"
              checked={settings.disableCinematicCaptures}
              onChange={(e) => gameSettings.setDisableCinematicCaptures(e.target.checked)}
            />
            <span className="settings-toggle-text">
              <span className="settings-label">Disable cinematic captures</span>
              <span className="settings-hint">Skips the duel and its camera; the captured piece just shatters.</span>
            </span>
          </label>

          <label
            className={'settings-toggle' + (cinematicsActive ? '' : ' is-disabled')}
            htmlFor="settings-cinematic-override"
          >
            <input
              type="checkbox"
              role="switch"
              id="settings-cinematic-override"
              checked={settings.cinematicOverrideFreeCam}
              disabled={!cinematicsActive}
              aria-describedby="settings-cinematic-override-hint"
              onChange={(e) => gameSettings.setCinematicOverrideFreeCam(e.target.checked)}
            />
            <span className="settings-toggle-text">
              <span className="settings-label">Cinematic captures override free cam</span>
              <span className="settings-hint" id="settings-cinematic-override-hint">
                {cinematicsActive
                  ? 'On: a capture takes the camera and then returns it exactly where it was. Off: your camera stays put.'
                  : 'Not used while cinematic captures or piece animations are off.'}
              </span>
            </span>
          </label>

          <div className="settings-section-label">Skins</div>
          <div className="settings-row">
            <label className="settings-label" htmlFor="settings-piece-skin">
              Piece set
            </label>
            <select
              className="hud-select settings-select"
              id="settings-piece-skin"
              value={settings.pieceSkin}
              onChange={(e) => gameSettings.setPieceSkin(e.target.value)}
            >
              {PIECE_SKIN_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
          <div className="settings-row">
            <label className="settings-label" htmlFor="settings-board-skin">
              Board
            </label>
            <select
              className="hud-select settings-select"
              id="settings-board-skin"
              value={settings.boardSkin}
              onChange={(e) => gameSettings.setBoardSkin(e.target.value)}
            >
              {BOARD_SKIN_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
          <div className="settings-hint">
            Marble is a polished static set; Animated is the rigged stone set; Sculpted sets come in four finishes. Board and pieces can be mixed freely. Sculpted textures download when first chosen, and the current look stays until they are ready. Piece changes apply right away, or as soon as a move in progress finishes.
          </div>

          <div className="settings-section-label">Graphics</div>
          <label className="settings-toggle" htmlFor="settings-realistic-lighting">
            <input
              type="checkbox"
              role="switch"
              id="settings-realistic-lighting"
              checked={settings.realisticLighting}
              onChange={(e) => gameSettings.setRealisticLighting(e.target.checked)}
            />
            <span className="settings-toggle-text">
              <span className="settings-label">Realistic lighting</span>
              <span className="settings-hint">
                Soft window light with long reflections, light bounced off the board and cathedral, and gentle shading where pieces meet the board. Hardware graphics only.
              </span>
            </span>
          </label>

          <label className="settings-toggle" htmlFor="settings-motion-blur">
            <input
              type="checkbox"
              role="switch"
              id="settings-motion-blur"
              checked={settings.motionBlur}
              onChange={(e) => gameSettings.setMotionBlur(e.target.checked)}
            />
            <span className="settings-toggle-text">
              <span className="settings-label">Motion blur</span>
              <span className="settings-hint">
                A light blur on moving pieces, flying fragments and camera moves. The board stays sharp when nothing moves.
              </span>
            </span>
          </label>
          <div className={'settings-row' + (settings.motionBlur ? '' : ' is-disabled')}>
            <label className="settings-label" htmlFor="settings-motion-blur-intensity">
              Blur strength
            </label>
            <input
              type="range"
              className="settings-range"
              id="settings-motion-blur-intensity"
              min={0.05}
              max={1}
              step={MOTION_BLUR_INTENSITY_STEP}
              value={settings.motionBlurIntensity}
              disabled={!settings.motionBlur}
              aria-valuetext={Math.round(settings.motionBlurIntensity * 100) + '%'}
              onChange={(e) => gameSettings.setMotionBlurIntensity(e.target.value)}
            />
          </div>

          <div className="settings-section-label">AI strength</div>
          <LevelSelect color="w" label="White AI level" value={settings.aiLevelWhite} />
          <LevelSelect color="b" label="Black AI level" value={settings.aiLevelBlack} />
          <div className="settings-hint">
            Each side plays at its own level in AI vs AI, and the AI uses its own colour's level when you play.
          </div>
        </div>
      )}
    </div>
  );
}
