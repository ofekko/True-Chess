/**
 * Data-driven emitter presets. Every effect in the app is one of these tables plus an emit call
 * from the interaction that owns it (see particleFx.ts); there are no hand-animated effects.
 * World presets are in metres and seconds; UI presets are in CSS pixels and seconds (y down).
 */
import { CURVE, type CurveId } from './curves.ts';

export type Rgb = readonly [number, number, number];

export type ColourSource =
  /** The caller's colour (e.g. the piece's marble), lightness-jittered */
  | { kind: 'input'; jitter: number }
  /** One of a fixed palette entry per particle */
  | { kind: 'palette'; colours: ReadonlyArray<Rgb>; jitter: number };

export type EmitShape =
  /** Directions inside a cone around the emit direction */
  | 'cone'
  /** Outward from the origin through each spawn point (in the spawn plane), tilted by the emit direction */
  | 'radial'
  /** Spawned on a shell around the origin and travelling inward, arriving as life ends */
  | 'converge';

export interface EmitterPreset {
  /** Particles per one-shot emit, [min, max] before density scaling. */
  burst: readonly [number, number];
  /** Particles per second for continuous emitters, before density scaling. */
  rate: number;
  shape: EmitShape;
  /** Cone half-angle (rad) around the emit direction, used by 'cone'. */
  spread: number;
  speed: readonly [number, number];
  life: readonly [number, number];
  size: readonly [number, number];
  opacity: readonly [number, number];
  sizeCurve: CurveId;
  opacityCurve: CurveId;
  colour: ColourSource;
  /** Share (0..1) of particles that become additive glints in glintColour. */
  glintShare: number;
  glintColour: Rgb;
  /** Spawn offset radius around the origin. */
  spawnRadius: number;
  /** Spawn in a flat ring/disc on this plane instead of a sphere. */
  spawnPlane: 'xz' | 'xy' | null;
  /** 1 = spawn on the ring edge, 0 = anywhere in the disc/sphere. */
  spawnOnEdge: number;
  gravityScale: number;
  dragLinear: number;
  dragQuadratic: number;
  groundCollide: boolean;
  bounce: number;
  friction: number;
  /** Fraction of the caller's velocity added to each particle. */
  inheritVelocity: number;
  /** Coarse grit: lit 3D shards near the camera instead of a dust card. */
  grit: boolean;
}

// Palette: marble dust per side (matches the Marble skin albedos and the fracture interiors),
// board stone tones, and the brazier firelight (0xff8e32) for warm glints.
export const PALETTE = {
  whiteMarbleDust: [0.9, 0.88, 0.84] as Rgb,
  charcoalMarbleDust: [0.34, 0.33, 0.34] as Rgb, // powdered dark marble reads lighter than its polish
  boardLight: [0.76, 0.7, 0.6] as Rgb,
  boardDark: [0.32, 0.29, 0.26] as Rgb,
  firelight: [1.0, 0.62, 0.3] as Rgb,
  // UI: --gold, --gold-bright, --text
  uiGold: [0.83, 0.69, 0.22] as Rgb,
  uiGoldBright: [0.96, 0.84, 0.43] as Rgb,
  uiText: [0.94, 0.93, 0.88] as Rgb,
} as const;

const base: EmitterPreset = {
  burst: [0, 0],
  rate: 0,
  shape: 'cone',
  spread: 0.6,
  speed: [0, 0],
  life: [0.5, 1],
  size: [0.01, 0.01],
  opacity: [0.3, 0.3],
  sizeCurve: CURVE.constant,
  opacityCurve: CURVE.fadeOut,
  colour: { kind: 'input', jitter: 0.06 },
  glintShare: 0,
  glintColour: PALETTE.firelight,
  spawnRadius: 0,
  spawnPlane: null,
  spawnOnEdge: 0,
  gravityScale: 0,
  dragLinear: 0,
  dragQuadratic: 0,
  groundCollide: false,
  bounce: 0,
  friction: 0,
  inheritVelocity: 0,
  grit: false,
};
const preset = (p: Partial<EmitterPreset>): EmitterPreset => Object.freeze({ ...base, ...p });

/** 3D scene effects (metres). */
export const WORLD_PRESETS = {
  /** Faint marble dust shed behind a travelling piece (rate scales with its speed). */
  dragDust: preset({
    rate: 12, shape: 'cone', spread: 1.1, speed: [0.03, 0.12], life: [0.9, 1.7],
    size: [0.02, 0.034], opacity: [0.156, 0.24], sizeCurve: CURVE.billow, opacityCurve: CURVE.smoke,
    spawnRadius: 0.06, spawnPlane: 'xz', spawnOnEdge: 0, gravityScale: 0.06, dragLinear: 2.4, dragQuadratic: 8,
    groundCollide: true, bounce: 0.08, friction: 7, inheritVelocity: 0.12,
  }),
  /** Soft dust puff where a piece lands, thrown along its travel direction. */
  dropPuff: preset({
    burst: [9, 12], shape: 'radial', speed: [0.18, 0.5], life: [0.9, 1.7],
    size: [0.036, 0.063], opacity: [0.33, 0.48], sizeCurve: CURVE.billow, opacityCurve: CURVE.smoke,
    spawnRadius: 0.155, spawnPlane: 'xz', spawnOnEdge: 1, gravityScale: 0.12, dragLinear: 3.2, dragQuadratic: 12,
    groundCollide: true, bounce: 0.05, friction: 9, inheritVelocity: 0.35,
  }),
  /** Small, precise ring of grit as the piece settles on its square. */
  snapBurst: preset({
    burst: [9, 13], shape: 'radial', speed: [0.14, 0.26], life: [0.22, 0.45],
    size: [0.009, 0.015], opacity: [0.7, 0.95], opacityCurve: CURVE.fadeOut,
    spawnRadius: 0.152, spawnPlane: 'xz', spawnOnEdge: 1, gravityScale: 0.4, dragLinear: 5, dragQuadratic: 0,
    groundCollide: true, bounce: 0.1, friction: 10, glintShare: 0.25,
  }),
  /** Fine marble dust thrown back from a capture (complements the fracture chunks). */
  captureDust: preset({
    burst: [23, 29], shape: 'cone', spread: 0.85, speed: [0.3, 1.0], life: [1.2, 2.4],
    size: [0.05, 0.09], opacity: [0.3, 0.45], sizeCurve: CURVE.billow, opacityCurve: CURVE.smoke,
    spawnRadius: 0.1, spawnOnEdge: 0, gravityScale: 0.12, dragLinear: 1.8, dragQuadratic: 4,
    groundCollide: true, bounce: 0.05, friction: 6,
  }),
  /** Coarse marble grit from a capture: lit 3D shards near the camera (dust cards cover it further out). */
  captureGrit: preset({
    burst: [10, 16], shape: 'cone', spread: 0.95, speed: [0.7, 1.7], life: [1.3, 2.2],
    size: [0.0049, 0.0105], opacity: [1, 1], opacityCurve: CURVE.constant,
    spawnRadius: 0.08, gravityScale: 1, dragLinear: 0.4, dragQuadratic: 0,
    groundCollide: true, bounce: 0.3, friction: 5, grit: true,
  }),
  /** A few soft firelit glimmers riding the capture dust. */
  captureGlint: preset({
    burst: [4, 7], shape: 'cone', spread: 1.2, speed: [0.35, 0.85], life: [0.35, 0.75],
    size: [0.022, 0.034], opacity: [0.65, 0.9], sizeCurve: CURVE.shrink, opacityCurve: CURVE.glint,
    spawnRadius: 0.08, gravityScale: 0.45, dragLinear: 1.6, glintShare: 1,
  }),
  /** Delicate converge at the base of a piece when it is selected. */
  selectConverge: preset({
    burst: [12, 16], shape: 'converge', life: [0.42, 0.6], size: [0.008, 0.013], opacity: [0.4, 0.6],
    sizeCurve: CURVE.shrink, opacityCurve: CURVE.gather, spawnRadius: 0.26, spawnPlane: 'xz', spawnOnEdge: 1, glintShare: 0.35,
  }),
  /** Barely-there motes rising around a hovered interactive piece or legal square. */
  hoverMote: preset({
    rate: 2.6, shape: 'cone', spread: 0.5, speed: [0.01, 0.03], life: [1.4, 2.4],
    size: [0.007, 0.011], opacity: [0.16, 0.3], opacityCurve: CURVE.fadeInOut,
    spawnRadius: 0.17, spawnPlane: 'xz', spawnOnEdge: 0.8, gravityScale: -0.004, dragLinear: 2.5, glintShare: 0.4,
  }),
  /** Long press: dust slowly gathering toward the pressed point. */
  holdGather: preset({
    rate: 22, shape: 'converge', life: [0.55, 0.8], size: [0.007, 0.011], opacity: [0.28, 0.45],
    sizeCurve: CURVE.shrink, opacityCurve: CURVE.gather, spawnRadius: 0.22, spawnPlane: null, glintShare: 0.3,
  }),
  /** Long press released: a soft outward breath of the gathered dust. */
  holdRelease: preset({
    burst: [10, 14], shape: 'radial', speed: [0.1, 0.22], life: [0.4, 0.75], size: [0.007, 0.012],
    opacity: [0.34, 0.5], opacityCurve: CURVE.fadeOut, spawnRadius: 0.03, dragLinear: 3, glintShare: 0.3,
  }),
} as const;

const uiGold: ColourSource = { kind: 'palette', colours: [PALETTE.uiGold, PALETTE.uiGoldBright, PALETTE.uiText], jitter: 0.05 };

/** DOM overlay effects (CSS px, y down). */
export const UI_PRESETS = {
  /** Tiny, short-lived tactile burst under a click/tap on a control. */
  tap: preset({
    burst: [6, 9], shape: 'cone', spread: Math.PI, speed: [28, 70], life: [0.16, 0.32], size: [0.9, 1.8],
    opacity: [0.45, 0.8], opacityCurve: CURVE.fadeOut, colour: uiGold, dragLinear: 7, spawnRadius: 2,
  }),
  /** A toggle locking into place: a slightly brighter, precise burst at the switch. */
  toggleLock: preset({
    burst: [8, 11], shape: 'radial', speed: [22, 50], life: [0.2, 0.36], size: [0.9, 1.6],
    opacity: [0.55, 0.9], opacityCurve: CURVE.fadeOut, colour: uiGold, dragLinear: 8, spawnRadius: 7,
    spawnPlane: 'xy', spawnOnEdge: 1, glintShare: 0.35, glintColour: PALETTE.uiGoldBright,
  }),
  /** Barely-visible motes drifting up off a hovered button. */
  hoverMote: preset({
    rate: 2.2, shape: 'cone', spread: 0.6, speed: [4, 10], life: [0.9, 1.6], size: [0.8, 1.4],
    opacity: [0.12, 0.26], opacityCurve: CURVE.fadeInOut, colour: uiGold, dragLinear: 1.5,
  }),
  /** One particle per panel-edge sample as a panel dissolves away. */
  panelDissolve: preset({
    burst: [1, 1], shape: 'cone', spread: 0.9, speed: [6, 22], life: [0.45, 0.85], size: [0.8, 1.6],
    opacity: [0.2, 0.42], opacityCurve: CURVE.fadeOut, colour: uiGold, dragLinear: 2, gravityScale: -0.12,
  }),
  /** One particle per panel-edge sample converging onto the panel as it opens / a banner appears. */
  panelConverge: preset({
    burst: [1, 1], shape: 'converge', life: [0.38, 0.6], size: [0.8, 1.5], opacity: [0.2, 0.45],
    sizeCurve: CURVE.shrink, opacityCurve: CURVE.gather, colour: uiGold, spawnRadius: 26, spawnOnEdge: 1, spawnPlane: 'xy',
  }),
} as const;

export type WorldPresetName = keyof typeof WORLD_PRESETS;
export type UiPresetName = keyof typeof UI_PRESETS;
