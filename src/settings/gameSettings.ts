import {
  DEFAULT_DIFFICULTY,
  DIFFICULTY_PRESETS,
  normalizeDifficultyId,
  type DifficultyId,
} from '../chess/stockfishProtocol.ts';
import { SCULPTED_FINISHES, isSculptedFinishId, type SculptedFinishId } from '../skins/skinRegistry.ts';

export type SideColor = 'w' | 'b';

/**
 * Chess piece skins. 'marble' is the static textured set (default); 'animated' is the rigged stone set;
 * the sculpted finishes are HQ's sculpted models in four materials (src/skins/skinRegistry.ts).
 */
export type PieceSkin = 'marble' | 'animated' | SculptedFinishId;
export const DEFAULT_PIECE_SKIN: PieceSkin = 'marble';
export const PIECE_SKIN_OPTIONS: ReadonlyArray<{ id: PieceSkin; label: string }> = [
  { id: 'marble', label: 'Marble' },
  { id: 'animated', label: 'Animated' },
  ...SCULPTED_FINISHES.map((f) => ({ id: f.id, label: 'Sculpted: ' + f.label })),
];

/** Any stored or requested value that is not a known skin falls back to the default (marble). */
export function normalizePieceSkin(value: unknown): PieceSkin {
  return value === 'marble' || value === 'animated' || isSculptedFinishId(value) ? value : DEFAULT_PIECE_SKIN;
}

/** Board skins. 'classic' is the original tiled board with the gold rim (default). */
export type BoardSkin = 'classic' | SculptedFinishId;
export const DEFAULT_BOARD_SKIN: BoardSkin = 'classic';
export const BOARD_SKIN_OPTIONS: ReadonlyArray<{ id: BoardSkin; label: string }> = [
  { id: 'classic', label: 'Classic' },
  ...SCULPTED_FINISHES.map((f) => ({ id: f.id, label: 'Sculpted: ' + f.label })),
];

export function normalizeBoardSkin(value: unknown): BoardSkin {
  return value === 'classic' || isSculptedFinishId(value) ? value : DEFAULT_BOARD_SKIN;
}

/** Particle effects level: Full, Subtle (sparser, fainter) or Off. */
export type ParticleEffects = 'full' | 'subtle' | 'off';
export const DEFAULT_PARTICLE_EFFECTS: ParticleEffects = 'full';
export const PARTICLE_EFFECTS_OPTIONS: ReadonlyArray<{ id: ParticleEffects; label: string }> = [
  { id: 'full', label: 'Full' },
  { id: 'subtle', label: 'Subtle' },
  { id: 'off', label: 'Off' },
];

export function normalizeParticleEffects(value: unknown): ParticleEffects {
  return value === 'full' || value === 'subtle' || value === 'off' ? value : DEFAULT_PARTICLE_EFFECTS;
}

/**
 * Motion blur strength, 0..1 (a fraction of a film shutter: 1 = the full frame interval). The UI slider
 * steps by 0.05; 0.35 reads as "subtle" and is what the blur starts at when first switched on.
 */
export const DEFAULT_MOTION_BLUR_INTENSITY = 0.35;
export const MOTION_BLUR_INTENSITY_STEP = 0.05;

export function normalizeMotionBlurIntensity(value: unknown): number {
  const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN;
  if (!Number.isFinite(n)) return DEFAULT_MOTION_BLUR_INTENSITY;
  const clamped = Math.min(1, Math.max(0, n));
  return Number((Math.round(clamped / MOTION_BLUR_INTENSITY_STEP) * MOTION_BLUR_INTENSITY_STEP).toFixed(2));
}

export const SETTINGS_KEYS = {
  cinematicOverrideFreeCam: 'wizard_chess_cinematic_override_free_cam',
  aiLevelWhite: 'wizard_chess_ai_level_white',
  aiLevelBlack: 'wizard_chess_ai_level_black',
  pieceSkin: 'wizard_chess_piece_skin',
  /** Added with the sculpted set; absent for existing users, who keep the classic board. */
  boardSkin: 'wizard_chess_board_skin',
  disablePieceAnimations: 'wizard_chess_disable_piece_animations',
  disableCinematicCaptures: 'wizard_chess_disable_cinematic_captures',
  particleEffects: 'wizard_chess_particle_effects',
  /** Added with realistic lighting; absent for existing users, who get it on (it only applies on hardware GPUs). */
  realisticLighting: 'wizard_chess_realistic_lighting',
  /** Added with motion blur; absent means off. */
  motionBlur: 'wizard_chess_motion_blur',
  motionBlurIntensity: 'wizard_chess_motion_blur_intensity',
  /** Single-difficulty key written by earlier versions; used as the default for both sides. */
  legacyAiDifficulty: 'wizard_chess_ai_difficulty',
} as const;

export interface KeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface GameSettings {
  cinematicOverrideFreeCam: boolean;
  aiLevelWhite: DifficultyId;
  aiLevelBlack: DifficultyId;
  pieceSkin: PieceSkin;
  /** Classic by default; independent of the piece skin. */
  boardSkin: BoardSkin;
  /** Off by default: pieces move directly with no travel, lean, turn or bump animation. */
  disablePieceAnimations: boolean;
  /** Off by default: captures skip the duel choreography and camera. */
  disableCinematicCaptures: boolean;
  /** Full by default. */
  particleEffects: ParticleEffects;
  /** On by default: area lights, scene-captured bounce light, ambient occlusion. Hardware GPUs only. */
  realisticLighting: boolean;
  /** Off by default. */
  motionBlur: boolean;
  /** 0..1, subtle (0.35) by default; only used while motion blur is on. */
  motionBlurIntensity: number;
}

export const DIFFICULTY_LEVEL_OPTIONS: ReadonlyArray<{ id: DifficultyId; label: string }> = (
  Object.keys(DIFFICULTY_PRESETS) as DifficultyId[]
).map((id) => ({ id, label: DIFFICULTY_PRESETS[id].label }));

/** localStorage, or null when it is unavailable (privacy modes, sandboxed frames, SSR/node). */
export function getDefaultStorage(): KeyValueStorage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

function safeGet(storage: KeyValueStorage | null, key: string): string | null {
  try {
    return storage ? storage.getItem(key) : null;
  } catch {
    return null;
  }
}

function safeSet(storage: KeyValueStorage | null, key: string, value: string): void {
  try {
    storage?.setItem(key, value);
  } catch {
    // Storage may be full or blocked; the in-memory value still applies for this session.
  }
}

function isDifficultyId(value: string | null): value is DifficultyId {
  return value !== null && Object.prototype.hasOwnProperty.call(DIFFICULTY_PRESETS, value);
}

export function loadGameSettings(storage: KeyValueStorage | null = getDefaultStorage()): GameSettings {
  const rawOverride = safeGet(storage, SETTINGS_KEYS.cinematicOverrideFreeCam);
  const legacy = normalizeDifficultyId(safeGet(storage, SETTINGS_KEYS.legacyAiDifficulty));
  const white = safeGet(storage, SETTINGS_KEYS.aiLevelWhite);
  const black = safeGet(storage, SETTINGS_KEYS.aiLevelBlack);
  return {
    // ON unless explicitly stored as 'false'
    cinematicOverrideFreeCam: rawOverride !== 'false',
    // A missing or corrupt per-side value falls back to the level that was in effect before
    aiLevelWhite: isDifficultyId(white) ? white : legacy,
    aiLevelBlack: isDifficultyId(black) ? black : legacy,
    pieceSkin: normalizePieceSkin(safeGet(storage, SETTINGS_KEYS.pieceSkin)),
    boardSkin: normalizeBoardSkin(safeGet(storage, SETTINGS_KEYS.boardSkin)),
    // OFF unless explicitly stored as 'true'
    disablePieceAnimations: safeGet(storage, SETTINGS_KEYS.disablePieceAnimations) === 'true',
    disableCinematicCaptures: safeGet(storage, SETTINGS_KEYS.disableCinematicCaptures) === 'true',
    particleEffects: normalizeParticleEffects(safeGet(storage, SETTINGS_KEYS.particleEffects)),
    // ON unless explicitly stored as 'false'
    realisticLighting: safeGet(storage, SETTINGS_KEYS.realisticLighting) !== 'false',
    // OFF unless explicitly stored as 'true'
    motionBlur: safeGet(storage, SETTINGS_KEYS.motionBlur) === 'true',
    motionBlurIntensity: normalizeMotionBlurIntensity(safeGet(storage, SETTINGS_KEYS.motionBlurIntensity)),
  };
}

export function resolveAiLevel(settings: GameSettings, color: SideColor): DifficultyId {
  return color === 'b' ? settings.aiLevelBlack : settings.aiLevelWhite;
}

export interface GameSettingsStore {
  get(): GameSettings;
  subscribe(listener: () => void): () => void;
  setCinematicOverrideFreeCam(value: boolean): void;
  setAiLevel(color: SideColor, level: string): void;
  /** Sets the same level for both sides (legacy single-difficulty API). */
  setAiLevelBothSides(level: string): void;
  setPieceSkin(skin: string): void;
  setBoardSkin(skin: string): void;
  setDisablePieceAnimations(value: boolean): void;
  setDisableCinematicCaptures(value: boolean): void;
  setParticleEffects(value: string): void;
  setRealisticLighting(value: boolean): void;
  setMotionBlur(value: boolean): void;
  setMotionBlurIntensity(value: number | string): void;
}

export function createGameSettingsStore(
  storage: KeyValueStorage | null = getDefaultStorage()
): GameSettingsStore {
  let state = loadGameSettings(storage);
  const listeners = new Set<() => void>();
  const commit = (next: GameSettings) => {
    state = next;
    listeners.forEach((l) => l());
  };
  return {
    get: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    setCinematicOverrideFreeCam(value) {
      safeSet(storage, SETTINGS_KEYS.cinematicOverrideFreeCam, value ? 'true' : 'false');
      commit({ ...state, cinematicOverrideFreeCam: Boolean(value) });
    },
    setAiLevel(color, level) {
      const id = normalizeDifficultyId(level);
      if (color === 'b') {
        safeSet(storage, SETTINGS_KEYS.aiLevelBlack, id);
        commit({ ...state, aiLevelBlack: id });
      } else {
        safeSet(storage, SETTINGS_KEYS.aiLevelWhite, id);
        commit({ ...state, aiLevelWhite: id });
      }
    },
    setAiLevelBothSides(level) {
      const id = normalizeDifficultyId(level);
      safeSet(storage, SETTINGS_KEYS.aiLevelWhite, id);
      safeSet(storage, SETTINGS_KEYS.aiLevelBlack, id);
      commit({ ...state, aiLevelWhite: id, aiLevelBlack: id });
    },
    setPieceSkin(skin) {
      const id = normalizePieceSkin(skin);
      safeSet(storage, SETTINGS_KEYS.pieceSkin, id);
      if (id !== state.pieceSkin) commit({ ...state, pieceSkin: id });
    },
    setBoardSkin(skin) {
      const id = normalizeBoardSkin(skin);
      safeSet(storage, SETTINGS_KEYS.boardSkin, id);
      if (id !== state.boardSkin) commit({ ...state, boardSkin: id });
    },
    setDisablePieceAnimations(value) {
      safeSet(storage, SETTINGS_KEYS.disablePieceAnimations, value ? 'true' : 'false');
      commit({ ...state, disablePieceAnimations: Boolean(value) });
    },
    setDisableCinematicCaptures(value) {
      safeSet(storage, SETTINGS_KEYS.disableCinematicCaptures, value ? 'true' : 'false');
      commit({ ...state, disableCinematicCaptures: Boolean(value) });
    },
    setParticleEffects(value) {
      const id = normalizeParticleEffects(value);
      safeSet(storage, SETTINGS_KEYS.particleEffects, id);
      if (id !== state.particleEffects) commit({ ...state, particleEffects: id });
    },
    setRealisticLighting(value) {
      safeSet(storage, SETTINGS_KEYS.realisticLighting, value ? 'true' : 'false');
      if (Boolean(value) !== state.realisticLighting) commit({ ...state, realisticLighting: Boolean(value) });
    },
    setMotionBlur(value) {
      safeSet(storage, SETTINGS_KEYS.motionBlur, value ? 'true' : 'false');
      if (Boolean(value) !== state.motionBlur) commit({ ...state, motionBlur: Boolean(value) });
    },
    setMotionBlurIntensity(value) {
      const v = normalizeMotionBlurIntensity(value);
      safeSet(storage, SETTINGS_KEYS.motionBlurIntensity, String(v));
      if (v !== state.motionBlurIntensity) commit({ ...state, motionBlurIntensity: v });
    },
  };
}

/** Shared singleton used by the HUD settings panel and the engine. */
export const gameSettings: GameSettingsStore = createGameSettingsStore();

export { DEFAULT_DIFFICULTY };

/**
 * Effective capture presentation for the current settings. Cinematics need piece animation;
 * the free-cam override only matters when the duel actually runs.
 */
export function resolveCapturePresentation(settings: GameSettings): {
  duel: boolean;
  overrideFreeCam: boolean;
} {
  const duel = !settings.disablePieceAnimations && !settings.disableCinematicCaptures;
  return { duel, overrideFreeCam: duel && settings.cinematicOverrideFreeCam };
}
