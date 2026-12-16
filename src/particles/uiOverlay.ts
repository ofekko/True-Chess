/**
 * UI particle layer: one fixed, pointer-events:none 2D canvas over the DOM HUD, menus and settings.
 * 2D rather than a second WebGL context: the UI layer peaks at a few hundred 1-2 px dots, Canvas2D
 * draws that in well under a millisecond, and it avoids a second GL context (and its memory and
 * context-loss limits) on mobile. It shares the particle core with the world layer and only runs
 * its rAF loop while something is alive or an ambient emitter is active.
 */
import { EmitterAccumulator, ParticleEngine, createEmitParams, resetEmitParams } from './particleEngine.ts';
import { UI_PRESETS } from './presets.ts';
import { sampleCurve } from './curves.ts';
import type { ParticleQuality } from './adaptiveDensity.ts';
import { ATLAS_COLS, ATLAS_ROWS, atlasFrame, cardRotation, CARD_SIZE_SCALE } from './cardMath.ts';
import { PALETTE } from './presets.ts';

const ATLAS_URL = new URL('./assets/smoke-atlas.webp', import.meta.url).href;
/** Specks at least this radius (CSS px) draw as a gold-tinted smoke frame, like the world dust; smaller ones stay dots. */
const SPRITE_MIN_RADIUS = 1.2;
const SPRITE_CELL = 48;

export const UI_PARTICLE_CAPACITY = 384;
const INTERACTIVE = 'button, [role="switch"], [role="tab"], select, input[type="checkbox"], a[href], .hud-btn';
const PANEL_SAMPLES = 30;

type Rect = { left: number; top: number; width: number; height: number };

export class UiParticleLayer {
  readonly engine = new ParticleEngine({
    capacity: UI_PARTICLE_CAPACITY,
    env: { gravityY: 160, groundY: Number.POSITIVE_INFINITY, restSpeed: 0 },
    seed: 0x0c0ffee,
  });
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private dpr = 1;
  private raf = 0;
  private lastMs = 0;
  private dirty = false;
  private installed = false;
  private readonly params = createEmitParams();
  private readonly hoverAcc = new EmitterAccumulator();
  private hoverEl: Element | null = null;
  private readonly fillCache = new Map<number, string>();
  private readonly scrollTops = new WeakMap<Element, number>();
  /** The smoke atlas pre-tinted to the UI gold once loaded (null until then: specks draw as dots). */
  private sprite: HTMLCanvasElement | null = null;
  private spriteRequested = false;
  readonly counts: Record<string, number> = {};

  get quality(): ParticleQuality {
    return this.engine.quality;
  }

  setQuality(q: ParticleQuality): void {
    this.engine.setQuality(q);
    if (q === 'off') {
      this.hoverEl = null;
      this.clearCanvas();
    } else {
      this.install();
    }
  }

  /** Real frame time from the main loop drives adaptive density (shared budget with the 3D scene). */
  sampleFrame(seconds: number): void {
    this.engine.density.sample(seconds);
  }

  private count(name: string, n: number): void {
    if (n > 0) this.counts[name] = (this.counts[name] || 0) + n;
  }

  private install(): void {
    if (this.installed || typeof document === 'undefined') return;
    this.installed = true;
    const c = document.createElement('canvas');
    c.className = 'ui-particle-layer';
    c.setAttribute('aria-hidden', 'true');
    c.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:9999;';
    document.body.appendChild(c);
    this.canvas = c;
    this.ctx = c.getContext('2d');
    this.resize();
    window.addEventListener('resize', () => this.resize(), { passive: true });
    document.addEventListener('pointerdown', (e) => this.onPointerDown(e), { capture: true, passive: true });
    document.addEventListener('change', (e) => this.onChange(e), { capture: true, passive: true });
    document.addEventListener('pointerover', (e) => this.onPointerOver(e), { capture: true, passive: true });
    document.addEventListener('pointerout', (e) => this.onPointerOut(e), { capture: true, passive: true });
    document.addEventListener('scroll', (e) => this.onScroll(e), { capture: true, passive: true });
  }

  private resize(): void {
    if (!this.canvas) return;
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.canvas.width = Math.round(window.innerWidth * this.dpr);
    this.canvas.height = Math.round(window.innerHeight * this.dpr);
    this.dirty = true;
    this.kick();
  }

  private enabled(): boolean {
    return this.installed && this.engine.quality !== 'off' && !document.hidden;
  }

  // ---- interactions -> presets ----

  private onPointerDown(e: PointerEvent): void {
    if (!this.enabled() || !(e.target instanceof Element) || !e.target.closest(INTERACTIVE)) return;
    this.tap(e.clientX, e.clientY);
  }

  /** Tiny tactile burst under a click/tap on a control. */
  tap(x: number, y: number): void {
    if (!this.enabled()) return;
    const p = resetEmitParams(this.params);
    this.count('tap', this.engine.emit(UI_PRESETS.tap, x, y, 0, p));
    this.kick();
  }

  private onChange(e: Event): void {
    const t = e.target;
    if (!this.enabled() || !(t instanceof HTMLInputElement) || t.type !== 'checkbox') return;
    // The visible switch track is the input itself when styled, else its label
    const el: Element = t.getBoundingClientRect().width > 4 ? t : t.closest('label') || t;
    const r = el.getBoundingClientRect();
    // Burst where the knob locks: right end when on, left end when off
    const x = t.checked ? r.left + r.width - r.height / 2 : r.left + r.height / 2;
    this.toggleLock(x, r.top + r.height / 2);
  }

  toggleLock(x: number, y: number): void {
    if (!this.enabled()) return;
    const p = resetEmitParams(this.params);
    p.dirX = 0; p.dirY = -0.2; p.dirZ = 0;
    this.count('toggleLock', this.engine.emit(UI_PRESETS.toggleLock, x, y, 0, p));
    this.kick();
  }

  private onPointerOver(e: PointerEvent): void {
    if (e.pointerType !== 'mouse' || !this.enabled() || !(e.target instanceof Element)) return;
    const el = e.target.closest('button, .hud-btn, [role="tab"]');
    if (el && el !== this.hoverEl && !(el as HTMLButtonElement).disabled) {
      this.hoverEl = el;
      this.hoverAcc.reset();
      this.kick();
    }
  }

  private onPointerOut(e: PointerEvent): void {
    if (!this.hoverEl) return;
    const to = e.relatedTarget;
    if (!(to instanceof Node) || !this.hoverEl.contains(to)) this.hoverEl = null;
  }

  /** Scrolling a panel nudges the dust floating over it a fraction of the scroll distance (parallax depth). */
  private onScroll(e: Event): void {
    const el = e.target;
    if (!(el instanceof Element) || this.engine.idle) {
      if (el instanceof Element) this.scrollTops.set(el, el.scrollTop);
      return;
    }
    const prev = this.scrollTops.get(el) ?? el.scrollTop;
    const delta = el.scrollTop - prev;
    this.scrollTops.set(el, el.scrollTop);
    if (!delta) return;
    const r = el.getBoundingClientRect();
    const pool = this.engine.pool;
    const shift = -delta * 0.12;
    for (let i = 0; i < pool.count; i++) {
      const x = pool.pos[i * 3], y = pool.pos[i * 3 + 1];
      if (x >= r.left && x <= r.left + r.width && y >= r.top && y <= r.top + r.height) pool.pos[i * 3 + 1] = y + shift;
    }
    this.dirty = true;
    this.kick();
  }

  /**
   * Sparse particles along a panel's edge as it appears ('in': converge onto the edge) or goes away
   * ('out': dissolve off the edge and drift up).
   */
  panelTransition(rect: Rect, direction: 'in' | 'out'): void {
    if (!this.enabled() || rect.width < 4 || rect.height < 4) return;
    const preset = direction === 'in' ? UI_PRESETS.panelConverge : UI_PRESETS.panelDissolve;
    const n = Math.round(PANEL_SAMPLES * this.engine.emissionScale);
    const perim = 2 * (rect.width + rect.height);
    const p = resetEmitParams(this.params);
    let spawned = 0;
    for (let k = 0; k < n; k++) {
      // Stratified samples around the perimeter
      let d = ((k + this.engine.range(0, 1)) / n) * perim;
      let x: number, y: number, nx: number, ny: number;
      if (d < rect.width) { x = rect.left + d; y = rect.top; nx = 0; ny = -1; }
      else if ((d -= rect.width) < rect.height) { x = rect.left + rect.width; y = rect.top + d; nx = 1; ny = 0; }
      else if ((d -= rect.height) < rect.width) { x = rect.left + rect.width - d; y = rect.top + rect.height; nx = 0; ny = 1; }
      else { d -= rect.width; x = rect.left; y = rect.top + rect.height - d; nx = -1; ny = 0; }
      p.dirX = nx; p.dirY = ny - 0.5; p.dirZ = 0;
      spawned += this.engine.emit(preset, x, y, 0, p, 1);
    }
    this.count(direction === 'in' ? 'panelConverge' : 'panelDissolve', spawned);
    this.kick();
  }

  panelTransitionFor(el: Element | null, direction: 'in' | 'out'): void {
    if (el) this.panelTransition(el.getBoundingClientRect(), direction);
  }

  // ---- loop ----

  private kick(): void {
    if (this.raf || !this.ctx) return;
    this.lastMs = performance.now();
    this.raf = requestAnimationFrame(this.tick);
  }

  private readonly tick = (): void => {
    this.raf = 0;
    const now = performance.now();
    const dt = Math.min(0.1, (now - this.lastMs) / 1000);
    this.lastMs = now;
    if (this.hoverEl && !this.hoverEl.isConnected) this.hoverEl = null;
    if (this.hoverEl && this.enabled()) {
      const n = this.engine.rateCount(this.hoverAcc, UI_PRESETS.hoverMote, dt);
      if (n > 0) {
        const r = this.hoverEl.getBoundingClientRect();
        const p = resetEmitParams(this.params);
        p.dirX = 0; p.dirY = -1; p.dirZ = 0;
        for (let k = 0; k < n; k++) {
          this.count('hoverMote', this.engine.emit(UI_PRESETS.hoverMote, r.left + this.engine.range(0.1, 0.9) * r.width, r.top + this.engine.range(0, 0.25) * r.height, 0, p, 1));
        }
      }
    }
    this.engine.step(dt);
    this.draw();
    if (!this.engine.idle || (this.hoverEl && this.enabled())) this.raf = requestAnimationFrame(this.tick);
  };

  private fillFor(r: number, g: number, b: number): string {
    const key = ((r * 31) | 0) * 1024 + ((g * 31) | 0) * 32 + ((b * 31) | 0);
    let s = this.fillCache.get(key);
    if (!s) {
      s = 'rgb(' + Math.round(r * 255) + ',' + Math.round(g * 255) + ',' + Math.round(b * 255) + ')';
      this.fillCache.set(key, s);
    }
    return s;
  }

  private loadSprite(): void {
    if (this.spriteRequested || typeof Image === 'undefined' || typeof document === 'undefined') return;
    this.spriteRequested = true;
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas');
      c.width = ATLAS_COLS * SPRITE_CELL;
      c.height = ATLAS_ROWS * SPRITE_CELL;
      const g = c.getContext('2d');
      if (!g) return;
      g.drawImage(img, 0, 0, c.width, c.height);
      g.globalCompositeOperation = 'source-in';
      const [r, gg, b] = PALETTE.uiGoldBright;
      g.fillStyle = 'rgb(' + Math.round(r * 255) + ',' + Math.round(gg * 255) + ',' + Math.round(b * 255) + ')';
      g.fillRect(0, 0, c.width, c.height);
      this.sprite = c;
    };
    img.src = ATLAS_URL;
  }

  private clearCanvas(): void {
    if (this.ctx && this.canvas) this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
  }

  private draw(): void {
    const ctx = this.ctx;
    if (!ctx || !this.canvas) return;
    const pool = this.engine.pool;
    if (pool.count === 0 && !this.dirty) return;
    this.dirty = pool.count > 0;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    let additive = -1;
    const sprite = this.sprite;
    if (!sprite) this.loadSprite();
    for (let i = 0; i < pool.count; i++) {
      const t = pool.t(i);
      const a = pool.alpha[i] * sampleCurve(pool.alphaCurve[i], t);
      if (a <= 0.004) continue;
      const add = pool.additive[i] > 0.5 ? 1 : 0;
      if (add !== additive) {
        ctx.globalCompositeOperation = add ? 'lighter' : 'source-over';
        additive = add;
      }
      const i3 = i * 3;
      const rad = Math.max(0.35, pool.size[i] * sampleCurve(pool.sizeCurve[i], t));
      const vx = pool.vel[i3], vy = pool.vel[i3 + 1];
      // Light motion blur: stretch along velocity (about 12 ms of travel), conserve brightness
      const stretch = Math.min(rad * 3, Math.hypot(vx, vy) * 0.012);
      if (sprite && !add && rad >= SPRITE_MIN_RADIUS) {
        // Same smoke frames as the board dust, spun slowly; drawn larger since a puff fills ~60% of its cell
        const seed = pool.seed[i];
        const f = atlasFrame(seed);
        const half = rad * CARD_SIZE_SCALE * 1.3;
        const rot = cardRotation(seed, pool.age[i]);
        const c = Math.cos(rot) * this.dpr, sn = Math.sin(rot) * this.dpr;
        ctx.setTransform(c, sn, -sn, c, pool.pos[i3] * this.dpr, pool.pos[i3 + 1] * this.dpr);
        ctx.globalAlpha = Math.min(1, a * 1.25);
        ctx.drawImage(sprite, (f % ATLAS_COLS) * SPRITE_CELL, Math.floor(f / ATLAS_COLS) * SPRITE_CELL, SPRITE_CELL, SPRITE_CELL, -half, -half, half * 2, half * 2);
        ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
        continue;
      }
      ctx.globalAlpha = Math.min(1, a * Math.sqrt(rad / (rad + stretch)));
      ctx.fillStyle = this.fillFor(pool.col[i3], pool.col[i3 + 1], pool.col[i3 + 2]);
      ctx.beginPath();
      ctx.ellipse(pool.pos[i3], pool.pos[i3 + 1], rad + stretch, rad, stretch > 0.05 ? Math.atan2(vy, vx) : 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }

  stats() {
    return {
      alive: this.engine.alive,
      peakAlive: this.engine.peakAlive,
      spawnedTotal: this.engine.spawnedTotal,
      quality: this.engine.quality,
      densityScale: this.engine.density.scale,
      looping: this.raf !== 0,
      counts: { ...this.counts },
    };
  }
}

/** Shared singleton: the engine sets its quality; React panels call panelTransition. */
export const uiParticles = new UiParticleLayer();
