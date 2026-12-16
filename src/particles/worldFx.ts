/**
 * World effect director: maps board interactions to presets on the shared engine and feeds the
 * Points renderer. It only observes positions the game already computes; it never writes game
 * state, piece transforms, timing or camera.
 */
import type * as THREE from 'three';
import { EmitterAccumulator, ParticleEngine, createEmitParams, resetEmitParams } from './particleEngine.ts';
import { WORLD_PRESETS, PALETTE, type Rgb } from './presets.ts';
import { WorldParticleRenderer } from './worldRenderer.ts';
import { GritRenderer } from './gritRenderer.ts';
import { LightShaft } from './lightShaft.ts';
import { SoftDepth } from './softDepth.ts';
import { gritEnabled, shaftEnabled } from './cardMath.ts';
import type { ParticleQuality } from './adaptiveDensity.ts';

type Vec = { x: number; y: number; z: number };
type Tracked = { position: Vec };
export type SideColor = 'w' | 'b';

export const WORLD_PARTICLE_CAPACITY = 1536;

export function marbleDustFor(color: SideColor): Rgb {
  return color === 'w' ? PALETTE.whiteMarbleDust : PALETTE.charcoalMarbleDust;
}

export interface WorldFxOptions {
  scene: THREE.Scene;
  groundY: number;
  /** Piece pedestal radius: trails start at its trailing edge rather than hidden under the base. */
  footprintRadius: number;
  seed?: number;
}

/** 'off' = no world particles; 'minimal' = only capture / drop / snap (reduced motion). */
export type WorldFxMode = 'normal' | 'minimal' | 'off';

export class WorldParticleFx {
  readonly engine: ParticleEngine;
  readonly renderer: WorldParticleRenderer;
  readonly grit: GritRenderer;
  readonly shaft: LightShaft;
  private softDepth: SoftDepth | null = null;
  private softDepthTried = false;
  private readonly scene: THREE.Scene;
  private readonly groundY: number;
  private readonly footprint: number;
  private readonly params = createEmitParams();
  private readonly trailAcc = new EmitterAccumulator();
  private readonly hoverAcc = new EmitterAccumulator();
  private readonly holdAcc = new EmitterAccumulator();
  private mode: WorldFxMode = 'normal';
  // Mover being tracked for the drag trail / landing puff
  private mover: Tracked | null = null;
  private moverColor: SideColor = 'w';
  private prevX = 0;
  private prevY = 0;
  private prevZ = 0;
  private velX = 0;
  private velY = 0;
  private velZ = 0;
  private airborne = false;
  private landedThisMove = false;
  private hover: { x: number; y: number; z: number; color: SideColor } | null = null;
  private hold: { x: number; y: number; z: number; color: SideColor; t: number } | null = null;
  /** Per-effect spawn counters for the perf note / debugging. */
  readonly counts: Record<string, number> = {};

  constructor(opts: WorldFxOptions) {
    this.groundY = opts.groundY;
    this.footprint = opts.footprintRadius;
    this.engine = new ParticleEngine({
      capacity: WORLD_PARTICLE_CAPACITY,
      env: { gravityY: -9.81, groundY: opts.groundY + 0.002, restSpeed: 0.03 },
      seed: opts.seed ?? 0x5eed,
    });
    this.scene = opts.scene;
    this.renderer = new WorldParticleRenderer(this.engine, opts.groundY);
    this.grit = new GritRenderer(this.engine);
    this.shaft = new LightShaft();
    opts.scene.add(this.renderer.mesh, this.grit.mesh, this.shaft.mesh);
  }

  setMode(quality: ParticleQuality, mode: WorldFxMode): void {
    this.mode = quality === 'off' ? 'off' : mode;
    this.engine.setQuality(this.mode === 'off' ? 'off' : quality);
    this.grit.enabled = gritEnabled(quality, this.mode);
    this.shaft.enabled = shaftEnabled(quality, this.mode);
    if (this.mode !== 'normal') {
      this.hover = null;
      this.hold = null;
    }
  }

  get active(): boolean {
    return this.mode !== 'off';
  }

  private count(name: string, n: number): void {
    this.counts[name] = (this.counts[name] || 0) + n;
  }

  private colourParams(color: SideColor) {
    const p = resetEmitParams(this.params);
    const [r, g, b] = marbleDustFor(color);
    p.r = r; p.g = g; p.b = b;
    return p;
  }

  /** A piece starts travelling (any move, including knight hops). */
  beginMove(mover: Tracked, color: SideColor): void {
    this.mover = mover;
    this.moverColor = color;
    this.prevX = mover.position.x;
    this.prevY = mover.position.y;
    this.prevZ = mover.position.z;
    this.velX = this.velY = this.velZ = 0;
    this.airborne = false;
    this.landedThisMove = false;
    this.trailAcc.reset();
  }

  /** Stop tracking without effects (revert / reset while a move is in flight). */
  cancelMove(): void {
    this.mover = null;
  }

  /** The move finished: the piece is on its square. Landing puff (unless a hop already landed) + snap. */
  endMove(mover: Tracked, color: SideColor): void {
    if (this.mover === mover) this.mover = null;
    if (this.mode === 'off') return;
    const { x, z } = mover.position;
    const h = Math.hypot(this.velX, this.velZ);
    if (!this.landedThisMove) {
      const p = this.colourParams(color);
      // Throw the puff along the direction of travel, a little more for a faster arrival
      const k = h > 1e-3 ? 0.45 / h : 0;
      p.dirX = this.velX * k; p.dirY = 0.18; p.dirZ = this.velZ * k;
      p.countScale = 0.55;
      p.speedScale = 0.8;
      this.count('dropPuff', this.engine.emit(WORLD_PRESETS.dropPuff, x, this.groundY + 0.004, z, p));
    }
    const s = this.colourParams(color);
    s.dirX = 0; s.dirY = 0.25; s.dirZ = 0;
    this.count('snapBurst', this.engine.emit(WORLD_PRESETS.snapBurst, x, this.groundY + 0.006, z, s));
  }

  /** A capture impact at the defender (dir = attacker -> defender, horizontal). */
  capture(x: number, y: number, z: number, dirX: number, dirZ: number, color: SideColor, fractured: boolean): void {
    if (this.mode === 'off') return;
    const p = this.colourParams(color);
    p.dirX = dirX; p.dirY = 0.42; p.dirZ = dirZ;
    // The real fracture already throws chunks; the shard fallback gets a little more dust to read as stone
    p.countScale = fractured ? 1 : 1.25;
    this.count('captureDust', this.engine.emit(WORLD_PRESETS.captureDust, x, y, z, p));
    p.dirY = 0.55;
    this.count('captureGrit', this.engine.emit(WORLD_PRESETS.captureGrit, x, y, z, p));
    p.dirY = 0.7;
    p.countScale = 1;
    this.count('captureGlint', this.engine.emit(WORLD_PRESETS.captureGlint, x, y, z, p));
    if (this.shaft.enabled) {
      this.shaft.trigger(x, this.groundY, z);
      this.count('lightShaft', 1);
    }
  }

  /** A piece was selected by the player. */
  select(x: number, z: number, color: SideColor): void {
    if (this.mode !== 'normal') return;
    const p = this.colourParams(color);
    this.count('selectConverge', this.engine.emit(WORLD_PRESETS.selectConverge, x, this.groundY + 0.03, z, p));
  }

  setHover(target: { x: number; y: number; z: number; color: SideColor } | null): void {
    this.hover = this.mode === 'normal' ? target : null;
    if (!this.hover) this.hoverAcc.reset();
  }

  holdStart(x: number, y: number, z: number, color: SideColor): void {
    if (this.mode !== 'normal') return;
    this.hold = { x, y, z, color, t: 0 };
    this.holdAcc.reset();
  }

  /** Ends a hold; returns true when it had gathered (so the caller can skip a duplicate burst). */
  holdEnd(release = true): boolean {
    const h = this.hold;
    this.hold = null;
    if (!h || !release || h.t < 0.12 || this.mode !== 'normal') return false;
    const p = this.colourParams(h.color);
    p.dirX = 0; p.dirY = 0.15; p.dirZ = 0;
    p.countScale = Math.min(1, 0.4 + h.t);
    this.count('holdRelease', this.engine.emit(WORLD_PRESETS.holdRelease, h.x, h.y, h.z, p));
    return true;
  }

  /** Per rendered frame (scene time dt): continuous emitters, simulation, GPU upload. */
  frame(dt: number, renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera): void {
    if (this.mode !== 'off' && dt > 0) {
      this.trackMover(dt);
      if (this.mode === 'normal') this.ambient(dt);
    }
    this.engine.step(dt);
    this.renderer.update(renderer, camera);
    this.grit.update(camera);
    this.shaft.update(dt);
  }

  /**
   * Scene light for the dust: ambient tint (sky + firelight), key-light colour and world direction
   * (toward the light), and the warm glint colour. Linear RGB.
   */
  setLighting(amb: Rgb, key: Rgb, keyDir: Rgb, glint: Rgb): void {
    this.renderer.setLighting(amb[0], amb[1], amb[2], key[0], key[1], key[2], glint[0], glint[1], glint[2]);
    this.renderer.setKeyLightDirection(keyDir[0], keyDir[1], keyDir[2]);
    this.shaft.setLight(keyDir[0], keyDir[1], keyDir[2], key[0], key[1], key[2]);
  }

  /** Pre-warms GPU shaders, SoftDepth target, and smoke atlas at load time so first capture has no compile hitch. */
  warmUp(renderer: THREE.WebGLRenderer, camera: THREE.Camera): void {
    this.renderer.prepareShaderWarmUp(renderer, camera, this.scene);
    const prevGritVis = this.grit.mesh.visible;
    const prevGritCount = this.grit.mesh.count;
    this.grit.mesh.count = 1;
    this.grit.mesh.visible = true;
    const prevShaftVis = this.shaft.mesh.visible;
    this.shaft.mesh.visible = true;
    try {
      renderer.compile(this.grit.mesh, camera, this.scene);
      renderer.compile(this.shaft.mesh, camera, this.scene);
    } catch {
      // Ignore in non-WebGL environments
    }
    this.grit.mesh.count = prevGritCount;
    this.grit.mesh.visible = prevGritVis;
    this.shaft.mesh.visible = prevShaftVis;

    if (!this.softDepthTried) {
      this.softDepthTried = true;
      this.softDepth = new SoftDepth(renderer);
      this.renderer.setSoftDepth(this.softDepth);
    }
    this.softDepth?.render(renderer, this.scene, camera);
  }

  /** Before the frame's main render: soft-particle depth pre-pass, only while dust cards are on screen. */
  prepareRender(renderer: THREE.WebGLRenderer, camera: THREE.Camera): void {
    if (this.mode === 'off' || !this.renderer.visible) return;
    if (!this.softDepthTried) {
      this.softDepthTried = true;
      this.softDepth = new SoftDepth(renderer);
      this.renderer.setSoftDepth(this.softDepth);
    }
    this.softDepth?.render(renderer, this.scene, camera);
  }

  private trackMover(dt: number): void {
    const m = this.mover;
    if (!m) return;
    const { x, y, z } = m.position;
    this.velX = (x - this.prevX) / dt;
    this.velY = (y - this.prevY) / dt;
    this.velZ = (z - this.prevZ) / dt;
    this.prevX = x; this.prevY = y; this.prevZ = z;
    const height = y - this.groundY;
    const speed = Math.hypot(this.velX, this.velZ);
    const wasAirborne = this.airborne;
    this.airborne = height > 0.015;
    if (wasAirborne && !this.airborne) {
      // Knight (or any hop) touching down: the most visible puff, scaled by impact speed
      this.landedThisMove = true;
      const p = this.colourParams(this.moverColor);
      const k = speed > 1e-3 ? 0.5 / speed : 0;
      p.dirX = this.velX * k; p.dirY = 0.2; p.dirZ = this.velZ * k;
      p.countScale = Math.min(1.2, 0.6 + Math.abs(this.velY) * 0.35);
      p.velX = this.velX; p.velY = 0; p.velZ = this.velZ;
      this.count('dropPuff', this.engine.emit(WORLD_PRESETS.dropPuff, x, this.groundY + 0.004, z, p));
      return;
    }
    if (this.mode !== 'normal' || speed < 0.12) return;
    // Dust shed behind the base; rate follows speed. Mid-hop the trail thins and falls away from the base.
    const rateScale = Math.min(1.6, speed / 0.7) * (this.airborne ? 0.35 : 1);
    const n = this.engine.rateCount(this.trailAcc, WORLD_PRESETS.dragDust, dt, rateScale);
    if (n <= 0) return;
    const p = this.colourParams(this.moverColor);
    const bx = -this.velX / speed, bz = -this.velZ / speed;
    p.dirX = bx; p.dirY = this.airborne ? -0.6 : 0.55; p.dirZ = bz;
    p.velX = this.velX; p.velY = 0; p.velZ = this.velZ;
    const back = this.footprint * (this.airborne ? 0.5 : 1.05);
    this.count('dragDust', this.engine.emit(WORLD_PRESETS.dragDust, x + bx * back, this.airborne ? y + 0.01 : this.groundY + 0.006, z + bz * back, p, n));
  }

  private ambient(dt: number): void {
    const hv = this.hover;
    if (hv) {
      const n = this.engine.rateCount(this.hoverAcc, WORLD_PRESETS.hoverMote, dt);
      if (n > 0) {
        const p = this.colourParams(hv.color);
        this.count('hoverMote', this.engine.emit(WORLD_PRESETS.hoverMote, hv.x, hv.y, hv.z, p, n));
      }
    }
    const h = this.hold;
    if (h) {
      h.t += dt;
      // Gathering ramps in after a short delay and builds while held
      const ramp = Math.min(1, Math.max(0, (h.t - 0.05) / 0.6));
      const n = this.engine.rateCount(this.holdAcc, WORLD_PRESETS.holdGather, dt, ramp);
      if (n > 0) {
        const p = this.colourParams(h.color);
        this.count('holdGather', this.engine.emit(WORLD_PRESETS.holdGather, h.x, h.y, h.z, p, n));
      }
    }
  }

  stats() {
    return {
      alive: this.engine.alive,
      peakAlive: this.engine.peakAlive,
      spawnedTotal: this.engine.spawnedTotal,
      densityScale: this.engine.density.scale,
      emissionScale: this.engine.emissionScale,
      mode: this.mode,
      quality: this.engine.quality,
      drawVisible: this.renderer.visible,
      cards: this.renderer.drawn,
      grit: this.grit.drawn,
      shaftActive: this.shaft.active,
      softDepth: !!(this.softDepth && this.softDepth.texture),
      counts: { ...this.counts },
    };
  }

  dispose(): void {
    this.mover = null;
    this.hover = null;
    this.hold = null;
    this.engine.clear();
    this.renderer.dispose();
    this.grit.dispose();
    this.shaft.dispose();
    this.softDepth?.dispose();
  }
}
