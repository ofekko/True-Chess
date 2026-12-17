import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createGameSettingsStore,
  normalizeParticleEffects,
  loadGameSettings,
  resolveAiLevel,
  SETTINGS_KEYS,
  normalizePieceSkin,
  normalizeBoardSkin,
  PIECE_SKIN_OPTIONS,
  BOARD_SKIN_OPTIONS,
  resolveCapturePresentation,
  type KeyValueStorage,
} from './gameSettings.ts';
import { normalizeDifficultyId } from '../chess/stockfishProtocol.ts';

function memoryStorage(initial: Record<string, string> = {}): KeyValueStorage & { data: Record<string, string> } {
  const data = { ...initial };
  return {
    data,
    getItem: (k) => (k in data ? data[k] : null),
    setItem: (k, v) => {
      data[k] = v;
    },
  };
}

const throwingStorage: KeyValueStorage = {
  getItem() {
    throw new Error('blocked');
  },
  setItem() {
    throw new Error('blocked');
  },
};

test('defaults: cinematic override ON, both AI levels = club (previous default)', () => {
  const s = loadGameSettings(memoryStorage());
  assert.equal(s.cinematicOverrideFreeCam, true);
  assert.equal(s.aiLevelWhite, 'club');
  assert.equal(s.aiLevelBlack, 'club');
});

test('defaults for both AI levels follow the legacy single difficulty that was in effect', () => {
  const s = loadGameSettings(memoryStorage({ [SETTINGS_KEYS.legacyAiDifficulty]: 'master' }));
  assert.equal(s.aiLevelWhite, 'master');
  assert.equal(s.aiLevelBlack, 'master');
});

test('per-side levels resolve independently and persist', () => {
  const storage = memoryStorage({ [SETTINGS_KEYS.legacyAiDifficulty]: 'master' });
  const store = createGameSettingsStore(storage);
  store.setAiLevel('w', 'novice');
  store.setAiLevel('b', 'grandmaster');
  assert.equal(resolveAiLevel(store.get(), 'w'), 'novice');
  assert.equal(resolveAiLevel(store.get(), 'b'), 'grandmaster');
  const reloaded = loadGameSettings(storage);
  assert.equal(reloaded.aiLevelWhite, 'novice');
  assert.equal(reloaded.aiLevelBlack, 'grandmaster');
});

test('bad stored values never produce an invalid level', () => {
  for (const bad of ['', 'expert', 'toString', '__proto__', 'NOVICE', 'null']) {
    assert.equal(normalizeDifficultyId(bad), 'club', bad);
  }
  const s = loadGameSettings(
    memoryStorage({
      [SETTINGS_KEYS.aiLevelWhite]: 'toString',
      [SETTINGS_KEYS.aiLevelBlack]: 'nonsense',
      [SETTINGS_KEYS.legacyAiDifficulty]: 'master',
      [SETTINGS_KEYS.cinematicOverrideFreeCam]: 'banana',
    })
  );
  assert.equal(s.aiLevelWhite, 'master');
  assert.equal(s.aiLevelBlack, 'master');
  assert.equal(s.cinematicOverrideFreeCam, true);
  const store = createGameSettingsStore(memoryStorage());
  store.setAiLevel('b', 'bogus');
  assert.equal(store.get().aiLevelBlack, 'club');
});

test('cinematic override toggle persists and notifies subscribers', () => {
  const storage = memoryStorage();
  const store = createGameSettingsStore(storage);
  let calls = 0;
  const off = store.subscribe(() => calls++);
  store.setCinematicOverrideFreeCam(false);
  assert.equal(store.get().cinematicOverrideFreeCam, false);
  assert.equal(loadGameSettings(storage).cinematicOverrideFreeCam, false);
  store.setCinematicOverrideFreeCam(true);
  assert.equal(loadGameSettings(storage).cinematicOverrideFreeCam, true);
  off();
  store.setCinematicOverrideFreeCam(false);
  assert.equal(calls, 2);
});

test('unavailable or throwing storage falls back to defaults and still works in memory', () => {
  for (const storage of [null, throwingStorage]) {
    const store = createGameSettingsStore(storage);
    assert.deepEqual(store.get(), { cinematicOverrideFreeCam: true, aiLevelWhite: 'club', aiLevelBlack: 'club', pieceSkin: 'marble', boardSkin: 'classic', disablePieceAnimations: false, disableCinematicCaptures: false, particleEffects: 'full' });
    store.setCinematicOverrideFreeCam(false);
    store.setAiLevel('w', 'master');
    assert.equal(store.get().cinematicOverrideFreeCam, false);
    assert.equal(store.get().aiLevelWhite, 'master');
  }
});

test('piece skin: defaults to marble, persists, and normalises bad values', () => {
  assert.equal(loadGameSettings(memoryStorage()).pieceSkin, 'marble');
  assert.equal(loadGameSettings(memoryStorage({ [SETTINGS_KEYS.pieceSkin]: 'animated' })).pieceSkin, 'animated');
  assert.equal(loadGameSettings(memoryStorage({ [SETTINGS_KEYS.pieceSkin]: 'gold' })).pieceSkin, 'marble');
  assert.equal(loadGameSettings(throwingStorage).pieceSkin, 'marble');
  assert.equal(normalizePieceSkin(undefined), 'marble');

  const storage = memoryStorage();
  const store = createGameSettingsStore(storage);
  let notified = 0;
  store.subscribe(() => notified++);
  store.setPieceSkin('animated');
  assert.equal(store.get().pieceSkin, 'animated');
  assert.equal(storage.data[SETTINGS_KEYS.pieceSkin], 'animated');
  assert.equal(loadGameSettings(storage).pieceSkin, 'animated');
  store.setPieceSkin('not-a-skin');
  assert.equal(store.get().pieceSkin, 'marble');
  assert.equal(storage.data[SETTINGS_KEYS.pieceSkin], 'marble');
  assert.equal(notified, 2);
  assert.doesNotThrow(() => createGameSettingsStore(throwingStorage).setPieceSkin('animated'));
});

test('motion and cinematic toggles default OFF, persist, and gate the duel/override', () => {
  const mem = new Map<string, string>();
  const storage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) };
  const store = createGameSettingsStore(storage);
  assert.equal(store.get().disablePieceAnimations, false);
  assert.equal(store.get().disableCinematicCaptures, false);
  assert.deepEqual(resolveCapturePresentation(store.get()), { duel: true, overrideFreeCam: true });

  store.setDisableCinematicCaptures(true);
  assert.equal(mem.get(SETTINGS_KEYS.disableCinematicCaptures), 'true');
  assert.deepEqual(resolveCapturePresentation(store.get()), { duel: false, overrideFreeCam: false });
  store.setDisableCinematicCaptures(false);
  store.setDisablePieceAnimations(true);
  assert.deepEqual(resolveCapturePresentation(store.get()), { duel: false, overrideFreeCam: false });

  const reloaded = loadGameSettings(storage);
  assert.equal(reloaded.disablePieceAnimations, true);
  assert.equal(reloaded.disableCinematicCaptures, false);
  mem.set(SETTINGS_KEYS.disablePieceAnimations, 'garbage');
  assert.equal(loadGameSettings(storage).disablePieceAnimations, false);
});

test('particle effects level defaults to Full, persists, and rejects unknown values', () => {
  const mem = new Map<string, string>();
  const storage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) };
  const store = createGameSettingsStore(storage);
  assert.equal(store.get().particleEffects, 'full');
  store.setParticleEffects('subtle');
  assert.equal(mem.get(SETTINGS_KEYS.particleEffects), 'subtle');
  assert.equal(createGameSettingsStore(storage).get().particleEffects, 'subtle');
  store.setParticleEffects('off');
  assert.equal(createGameSettingsStore(storage).get().particleEffects, 'off');
  mem.set(SETTINGS_KEYS.particleEffects, 'sparkly');
  assert.equal(createGameSettingsStore(storage).get().particleEffects, 'full');
  assert.equal(normalizeParticleEffects(undefined), 'full');
});

test('sculpted piece skins: valid finishes persist, unknown values fall back to marble', () => {
  for (const id of ['cream-marble', 'copper-slate', 'walnut-oak', 'carrara-green']) {
    assert.equal(normalizePieceSkin(id), id);
    assert.equal(loadGameSettings(memoryStorage({ [SETTINGS_KEYS.pieceSkin]: id })).pieceSkin, id);
  }
  assert.equal(normalizePieceSkin('Cream-Marble'), 'marble');
  assert.equal(normalizePieceSkin(42), 'marble');
  assert.deepEqual(PIECE_SKIN_OPTIONS.slice(0, 2).map((o) => o.id), ['marble', 'animated']);
  assert.equal(PIECE_SKIN_OPTIONS.length, 6);
});

test('board skin: existing users (no stored key) keep classic; persists and validates', () => {
  // Migration: storage written by earlier versions has no board key at all
  const legacy = memoryStorage({ [SETTINGS_KEYS.pieceSkin]: 'animated' });
  assert.equal(loadGameSettings(legacy).boardSkin, 'classic');
  assert.equal(loadGameSettings(legacy).pieceSkin, 'animated');
  assert.equal(loadGameSettings(memoryStorage({ [SETTINGS_KEYS.boardSkin]: 'bogus' })).boardSkin, 'classic');
  assert.equal(loadGameSettings(memoryStorage({ [SETTINGS_KEYS.boardSkin]: 'walnut-oak' })).boardSkin, 'walnut-oak');
  assert.equal(loadGameSettings(throwingStorage).boardSkin, 'classic');
  assert.equal(normalizeBoardSkin(null), 'classic');
  assert.equal(BOARD_SKIN_OPTIONS[0].id, 'classic');
  assert.equal(BOARD_SKIN_OPTIONS.length, 5);

  const storage = memoryStorage();
  const store = createGameSettingsStore(storage);
  let notified = 0;
  store.subscribe(() => notified++);
  store.setBoardSkin('carrara-green');
  assert.equal(store.get().boardSkin, 'carrara-green');
  assert.equal(storage.data[SETTINGS_KEYS.boardSkin], 'carrara-green');
  assert.equal(store.get().pieceSkin, 'marble', 'board and piece skins are independent');
  store.setBoardSkin('carrara-green');
  store.setBoardSkin('nope');
  assert.equal(store.get().boardSkin, 'classic');
  assert.equal(notified, 2);
  assert.doesNotThrow(() => createGameSettingsStore(throwingStorage).setBoardSkin('walnut-oak'));
});
