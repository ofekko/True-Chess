/**
 * Registry of the sculpted chess set (HQ's board + piece models) and its four finishes.
 * Pure data and helpers (no three.js) so it can be unit-tested and shared by settings and the engine.
 * Assets are built by scripts/build_sculpted_skins.py into public/assets/skins/.
 */

export type SculptedFinishId = 'cream-marble' | 'copper-slate' | 'walnut-oak' | 'carrara-green';
export type SculptedSide = 'w' | 'b';
export type SculptedPieceType = 'pawn' | 'rook' | 'knight' | 'bishop' | 'queen' | 'king';

export interface SculptedFinish {
  id: SculptedFinishId;
  label: string;
  /** Texture URLs relative to the app root. One atlas per finish holds both the light and dark regions. */
  albedo: string;
  normal: string;
  roughness: string;
  metalness: number;
  envMapIntensity: number;
}

export const SCULPTED_ASSET_BASE = './assets/skins/';
export const SCULPTED_GEOMETRY_URL = SCULPTED_ASSET_BASE + 'sculpted-set.glb';
/** Ambient occlusion is baked from the shared geometry, so one map serves every finish. */
export const SCULPTED_AO_URL = SCULPTED_ASSET_BASE + 'ao.webp';

function finish(id: SculptedFinishId, label: string, envMapIntensity: number): SculptedFinish {
  const dir = SCULPTED_ASSET_BASE + id + '/';
  return { id, label, albedo: dir + 'albedo.webp', normal: dir + 'normal.webp', roughness: dir + 'rough.webp', metalness: 0.05, envMapIntensity };
}

export const SCULPTED_FINISHES: ReadonlyArray<SculptedFinish> = [
  finish('cream-marble', 'Cream & Dark Marble', 0.8),
  finish('copper-slate', 'Copper & Grey Slate', 0.9),
  finish('walnut-oak', 'Walnut & Light Oak', 0.6),
  finish('carrara-green', 'Carrara & Green Marble', 0.9),
];

export function isSculptedFinishId(value: unknown): value is SculptedFinishId {
  return typeof value === 'string' && SCULPTED_FINISHES.some((f) => f.id === value);
}

export function getSculptedFinish(id: SculptedFinishId): SculptedFinish {
  const f = SCULPTED_FINISHES.find((x) => x.id === id);
  if (!f) throw new Error('Unknown sculpted finish: ' + id);
  return f;
}

/**
 * Node name of a piece in sculpted-set.glb. White and Black share one model per type but use different
 * UV sets: White's UVs point at the atlas's light islands, Black's at the dark ones (the islands are
 * not a constant offset apart, so they are exported as two meshes sharing position/normal/index data).
 */
export function sculptedPieceNodeName(type: SculptedPieceType, side: SculptedSide): string {
  return type + '_' + (side === 'w' ? 'w' : 'b');
}

export const SCULPTED_BOARD_NODE = 'Board';

/**
 * Geometry units are board squares: pieces stand at y = 0 on their square centre facing +Z, and the
 * board's playing surface is y = 0 with the 8x8 grid centred on the origin. The engine scales both by its
 * square size, so the sculpted board's squares line up exactly with boardToWorld().
 */
export const SCULPTED_UNITS_PER_SQUARE = 1;

/** Cache key for a fracture source: per skin, piece type and (when UVs differ per side) colour. */
export function fractureSourceKey(skin: string, type: string, side: SculptedSide): string {
  return isSculptedFinishId(skin) ? skin + ':' + type + ':' + side : skin + ':' + type;
}
