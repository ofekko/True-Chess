import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent } from 'react';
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
import SkinSwatchPicker from './SkinSwatchPicker';
import { OrnateFrame } from './components/OrnateAssets';

type SettingsTab = 'look' | 'effects' | 'match';

const SETTINGS_TABS: ReadonlyArray<{ id: SettingsTab; label: string }> = [
  { id: 'look', label: 'Look' },
  { id: 'effects', label: 'Effects' },
  { id: 'match', label: 'Match' },
];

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
  const [activeTab, setActiveTab] = useState<SettingsTab>('look');
  const wrapRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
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

  // Re-measure rect when tabs change panel height so closing particles trace the latest edge
  useLayoutEffect(() => {
    if (open && panelRef.current) {
      lastPanelRect.current = panelRef.current.getBoundingClientRect();
    }
  }, [open, activeTab]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent | globalThis.KeyboardEvent) => {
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

  const handleTabKeyDown = (e: KeyboardEvent<HTMLButtonElement>, index: number) => {
    let next = index;
    if (e.key === 'ArrowRight') next = (index + 1) % SETTINGS_TABS.length;
    else if (e.key === 'ArrowLeft') next = (index - 1 + SETTINGS_TABS.length) % SETTINGS_TABS.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = SETTINGS_TABS.length - 1;
    else return;

    e.preventDefault();
    const tab = SETTINGS_TABS[next];
    if (tab) {
      setActiveTab(tab.id);
      tabRefs.current[next]?.focus();
    }
  };

  return (
    <div className="settings-wrap" ref={wrapRef}>
      <div className="plate-focus-wrap settings-btn-wrap">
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
          <svg
            viewBox="0 0 24 24"
            width="20"
            height="20"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.7"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
            focusable="false"
          >
            <circle cx="12" cy="12" r="3.2" />
            <path d="M19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.7 1.7 0 0 0-1.87-.34 1.7 1.7 0 0 0-1.03 1.56V21a2 2 0 1 1-4 0v-.09a1.7 1.7 0 0 0-1.11-1.56 1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.7 1.7 0 0 0 .34-1.87 1.7 1.7 0 0 0-1.56-1.03H3a2 2 0 1 1 0-4h.09a1.7 1.7 0 0 0 1.56-1.11 1.7 1.7 0 0 0-.34-1.87l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.7 1.7 0 0 0 1.87.34h.01A1.7 1.7 0 0 0 10 3.09V3a2 2 0 1 1 4 0v.09a1.7 1.7 0 0 0 1.03 1.56 1.7 1.7 0 0 0 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.7 1.7 0 0 0-.34 1.87v.01A1.7 1.7 0 0 0 20.91 10H21a2 2 0 1 1 0 4h-.09a1.7 1.7 0 0 0-1.56 1.03z" />
          </svg>
        </button>
      </div>

      {open && (
        <div className="settings-panel-elev">
          <div
            className="settings-panel engraved-panel ornate"
            id="settings-panel"
            ref={panelRef}
            role="dialog"
            aria-label="Settings"
            data-settings-panel
          >
            <OrnateFrame />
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

            <div className="settings-tabs" role="tablist" aria-label="Settings sections">
              {SETTINGS_TABS.map((tab, idx) => (
                <button
                  key={tab.id}
                  ref={(el) => {
                    tabRefs.current[idx] = el;
                  }}
                  type="button"
                  role="tab"
                  id={`settings-tab-${tab.id}`}
                  aria-selected={activeTab === tab.id}
                  aria-controls={`settings-tabpanel-${tab.id}`}
                  tabIndex={activeTab === tab.id ? 0 : -1}
                  className={`settings-tab ${activeTab === tab.id ? 'active' : ''}`}
                  onClick={() => setActiveTab(tab.id)}
                  onKeyDown={(e) => handleTabKeyDown(e, idx)}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="settings-body">
              {activeTab === 'look' && (
                <div
                  id="settings-tabpanel-look"
                  role="tabpanel"
                  aria-labelledby="settings-tab-look"
                  className="settings-tabpanel"
                >
                  <div className="settings-section-label">Piece Set</div>
                  <SkinSwatchPicker
                    id="settings-piece-skin"
                    label="Piece set"
                    options={PIECE_SKIN_OPTIONS}
                    value={settings.pieceSkin}
                    onChange={(nextId) => gameSettings.setPieceSkin(nextId)}
                  />

                  <div className="settings-section-label">Board</div>
                  <SkinSwatchPicker
                    id="settings-board-skin"
                    label="Board"
                    options={BOARD_SKIN_OPTIONS}
                    value={settings.boardSkin}
                    onChange={(nextId) => gameSettings.setBoardSkin(nextId)}
                  />

                  <div className="settings-hint">
                    Board and pieces can be mixed freely. Sculpted textures load when first chosen; piece changes apply immediately or once a move finishes.
                  </div>
                </div>
              )}

              {activeTab === 'effects' && (
                <div
                  id="settings-tabpanel-effects"
                  role="tabpanel"
                  aria-labelledby="settings-tab-effects"
                  className="settings-tabpanel"
                >
                  <div className="settings-section-label">Motion &amp; Particles</div>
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

                  <div className="settings-field-block">
                    <span className="settings-label" id="settings-particle-effects-label">
                      Particle effects
                    </span>
                    <div
                      id="settings-particle-effects"
                      role="radiogroup"
                      aria-labelledby="settings-particle-effects-label"
                      className="segmented-control"
                    >
                      {PARTICLE_EFFECTS_OPTIONS.map((opt) => {
                        const active = settings.particleEffects === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            role="radio"
                            aria-checked={active}
                            className={`segmented-btn ${active ? 'active' : ''}`}
                            onClick={() => gameSettings.setParticleEffects(opt.id)}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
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
                      <span className="settings-hint">
                        Skips the duel and its camera; the captured piece just shatters.
                      </span>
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
                          ? 'On: a capture takes the camera and returns it. Off: your camera stays put.'
                          : 'Not used while cinematic captures or piece animations are off.'}
                      </span>
                    </span>
                  </label>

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
                      <span className="settings-label">Optimize Lighting</span>
                      <span className="settings-hint">
                        Uses a faster, simpler lighting path when enabled. Turn off for richer shadows and reflections.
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
                        Light blur on moving pieces, fragments and camera moves.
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
                </div>
              )}

              {activeTab === 'match' && (
                <div
                  id="settings-tabpanel-match"
                  role="tabpanel"
                  aria-labelledby="settings-tab-match"
                  className="settings-tabpanel"
                >
                  <div className="settings-section-label">AI Strength</div>
                  <LevelSelect color="w" label="White AI level" value={settings.aiLevelWhite} />
                  <LevelSelect color="b" label="Black AI level" value={settings.aiLevelBlack} />
                  <div className="settings-hint">
                    Each side plays at its own level in AI vs AI, and the AI uses its own colour's level when you play.
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
