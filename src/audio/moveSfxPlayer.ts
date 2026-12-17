export const MOVE_SFX_FILES = [
  'assets/aistudio/1_00c3b587.opus',
  'assets/aistudio/2_d075b001.opus',
  'assets/aistudio/3_be7d5014.opus',
  'assets/aistudio/4_54b30ce3.opus',
  'assets/aistudio/5_278aabd9.opus',
  'assets/aistudio/6_b7317e40.opus',
  'assets/aistudio/7_718f6ee6.opus',
  'assets/aistudio/8_d51d0d93.opus',
  'assets/aistudio/9_f7de9994.opus',
] as const;

/** One-shot event sounds layered over (or accompanying) the move sounds. */
export const EVENT_SFX_FILES = {
  castle: 'assets/aistudio/castle_6e2940e2.opus',
  check: 'assets/aistudio/check_a45eb961.opus',
  checkmate: 'assets/aistudio/checkmate_d74502f9.opus',
  promote: 'assets/aistudio/promote_b5a0a380.opus',
  drag: 'assets/aistudio/drag_b4b18bb1.opus',
  notify: 'assets/aistudio/notify_99775d76.opus',
  bump: 'assets/aistudio/bump_b2b88dd0.opus',
  clang: 'assets/aistudio/clang_8049320e.opus',
} as const;

export const BREAK_SFX_FILES = [
  'assets/aistudio/break1_345af4fe.opus',
  'assets/aistudio/break2_ffff202e.opus',
  'assets/aistudio/break3_044f9df6.opus',
  'assets/aistudio/break4_92eb8cbb.opus',
] as const;

export type SingleEventSfxName = keyof typeof EVENT_SFX_FILES;
export type EventSfxName = SingleEventSfxName | 'break';

/** Event sounds have a single variation, so each play gets a random playbackRate within 1 ± this fraction. */
export const EVENT_SFX_PITCH_SPREAD = 0.05;

export function randomPlaybackRate(rng: () => number = Math.random, spread: number = EVENT_SFX_PITCH_SPREAD): number {
  return 1 + (rng() * 2 - 1) * spread;
}

/** Pieces bumping each other: wider pitch spread (±7%) plus volume jitter so repeats never sound identical. */
export const BUMP_SFX_PITCH_SPREAD = 0.07;
export const BUMP_SFX_VOLUME_JITTER = 0.15;

/** Piece breaking & contact impact sounds: softer 0.42 stone break + muted clang, both pitch-varied (±7%). */
export const BREAK_SFX_VOLUME = 0.42;
export const CLANG_SFX_VOLUME = 0;
export const BREAK_SFX_PITCH_SPREAD = 0.07;
export const CLANG_SFX_PITCH_SPREAD = 0.07;

/** Volume of the layered piece-travel sound. */
export const DRAG_SFX_VOLUME = 0.3;

export interface MoveStartSfxPlan {
  move: boolean;
  drag: boolean;
  castle: boolean;
}

/**
 * Which sounds fire when a piece starts moving. Castling plays only the castle sound (no 1-9 move
 * sound, no drag, for king or rook); knight moves get no drag sound; everything else gets move + drag.
 */
export function getMoveStartSfxPlan(pieceType: string, isCastling: boolean): MoveStartSfxPlan {
  if (isCastling) return { move: false, drag: false, castle: true };
  return { move: true, drag: pieceType !== 'knight', castle: false };
}

export interface MoveSfxStatus {
  totalClips: number;
  loadedCount: number;
  decodedCount: number;
  playCount: number;
  lastPlayedIndex: number | null;
  lastPlayedFile: string | null;
  muted: boolean;
  eventClips: { total: number; loaded: number; decoded: number };
  eventPlayCount: number;
  lastEvent: EventSfxName | null;
  lastEventRate: number | null;
  breakClips: { total: number; lastBreakIndex: number | null; lastBreakFile: string | null };
}

/**
 * Creates a shuffle-bag selector over [0..count-1] so all clips rotate fairly
 * and no identical clip plays twice in a row across bag refills.
 */
export function createMoveSfxSelector(count: number = MOVE_SFX_FILES.length, rng: () => number = Math.random) {
  let bag: number[] = [];
  let lastIndex: number | null = null;

  function refillBag() {
    bag = Array.from({ length: count }, (_, i) => i);
    for (let i = bag.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const tmp = bag[i];
      bag[i] = bag[j];
      bag[j] = tmp;
    }
    // Avoid immediate repeat across bag boundary when count > 1
    if (count > 1 && lastIndex !== null && bag[bag.length - 1] === lastIndex) {
      const swapIdx = 0;
      const tmp = bag[swapIdx];
      bag[swapIdx] = bag[bag.length - 1];
      bag[bag.length - 1] = tmp;
    }
  }

  return function nextIndex(): number {
    if (count <= 0) return 0;
    if (bag.length === 0) {
      refillBag();
    }
    const picked = bag.pop()!;
    lastIndex = picked;
    return picked;
  };
}

function resolveAssetUrl(relativePath: string): string {
  const base =
    (typeof import.meta !== 'undefined' && (import.meta as { env?: { BASE_URL?: string } }).env?.BASE_URL) ||
    './';
  const normalizedBase = base.endsWith('/') ? base : `${base}/`;
  return `${normalizedBase}${relativePath}`;
}

export class MoveSfxPlayer {
  private readonly urls: string[];
  private readonly moveCount: number;
  private readonly eventNames: SingleEventSfxName[];
  private readonly breakFiles: readonly string[];
  private readonly breakCount: number;
  private readonly rng: () => number;
  private readonly pickNextIndex: () => number;
  private readonly pickNextBreakIndex: () => number;
  private rawBuffers: Array<ArrayBuffer | null>;
  private decodedBuffers: Array<AudioBuffer | null>;
  private htmlAudios: Array<HTMLAudioElement | null>;
  private audioCtx: AudioContext | null = null;
  private preloadPromise: Promise<void> | null = null;
  private decodingInFlight = false;
  private muted = false;
  private playCount = 0;
  private lastPlayedIndex: number | null = null;
  private lastPlayedFile: string | null = null;
  private eventPlayCount = 0;
  private lastEvent: EventSfxName | null = null;
  private lastEventRate: number | null = null;
  private lastBreakIndex: number | null = null;
  private lastBreakFile: string | null = null;

  // Clips are stored move clips first, then single event clips, then the 4 break variations.
  constructor(
    files: readonly string[] = MOVE_SFX_FILES,
    eventFiles: Partial<Record<SingleEventSfxName, string>> = EVENT_SFX_FILES,
    rng: () => number = Math.random,
    breakFiles: readonly string[] = BREAK_SFX_FILES
  ) {
    this.eventNames = (Object.keys(eventFiles) as SingleEventSfxName[]).filter((name) => eventFiles[name]);
    this.breakFiles = breakFiles;
    this.breakCount = breakFiles.length;
    const allFiles = [
      ...files,
      ...this.eventNames.map((name) => eventFiles[name] as string),
      ...breakFiles,
    ];
    this.moveCount = files.length;
    this.rng = rng;
    this.urls = allFiles.map(resolveAssetUrl);
    this.pickNextIndex = createMoveSfxSelector(files.length, rng);
    this.pickNextBreakIndex = createMoveSfxSelector(breakFiles.length, rng);
    this.rawBuffers = Array.from({ length: allFiles.length }, () => null);
    this.decodedBuffers = Array.from({ length: allFiles.length }, () => null);
    this.htmlAudios = Array.from({ length: allFiles.length }, () => null);
  }

  private ensureAudioContext(): AudioContext | null {
    if (this.audioCtx) return this.audioCtx;
    if (typeof window === 'undefined') return null;
    const win = window as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext };
    const Ctx = win.AudioContext || win.webkitAudioContext;
    if (!Ctx) return null;
    try {
      this.audioCtx = new Ctx();
    } catch {
      this.audioCtx = null;
    }
    return this.audioCtx;
  }

  public async preload(): Promise<void> {
    if (this.preloadPromise) return this.preloadPromise;

    this.preloadPromise = (async () => {
      if (typeof Audio !== 'undefined') {
        for (let i = 0; i < this.urls.length; i++) {
          try {
            const el = new Audio(this.urls[i]);
            el.preload = 'auto';
            this.htmlAudios[i] = el;
          } catch {
            this.htmlAudios[i] = null;
          }
        }
      }

      if (typeof fetch !== 'undefined') {
        await Promise.all(
          this.urls.map(async (url, idx) => {
            try {
              const res = await fetch(url);
              if (!res.ok) return;
              this.rawBuffers[idx] = await res.arrayBuffer();
            } catch {
              // Keep HTMLAudio fallback if fetch fails
            }
          })
        );
      }

      void this.decodeLoadedBuffers();
    })();

    return this.preloadPromise;
  }

  private async decodeLoadedBuffers(): Promise<void> {
    if (this.decodingInFlight) return;
    const ctx = this.ensureAudioContext();
    if (!ctx) return;

    this.decodingInFlight = true;
    try {
      await Promise.all(
        this.rawBuffers.map(async (raw, idx) => {
          if (!raw || this.decodedBuffers[idx]) return;
          try {
            const decoded = await ctx.decodeAudioData(raw.slice(0));
            this.decodedBuffers[idx] = decoded;
          } catch {
            // Browser may fall back to HTMLAudioElement if decodeAudioData rejects
          }
        })
      );
    } finally {
      this.decodingInFlight = false;
    }
  }

  public unlock(): void {
    const ctx = this.ensureAudioContext();
    if (ctx && ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    void this.decodeLoadedBuffers();
  }

  public setMuted(muted: boolean): boolean {
    this.muted = Boolean(muted);
    return this.muted;
  }

  public playMoveSound(options: { volume?: number } = {}): number | null {
    if (this.moveCount === 0) return null;
    const idx = this.pickNextIndex();
    this.playCount += 1;
    this.lastPlayedIndex = idx;
    this.lastPlayedFile = MOVE_SFX_FILES[idx] ?? this.urls[idx] ?? null;

    if (this.muted) return idx;

    this.startClip(idx, Math.max(0, Math.min(1, options.volume ?? 0.82)), 1);
    return idx;
  }

  /**
   * Plays a single-variation event sound with a slight random pitch (playbackRate 0.95–1.05).
   * Returns the playbackRate used, or null if the sound is unknown. Honors mute like move sounds.
   */
  public playEventSound(
    name: EventSfxName,
    options: { volume?: number; pitchSpread?: number } = {}
  ): number | null {
    if (name === 'break') return this.playBreak(options);
    const idx = this.eventNames.indexOf(name);
    if (idx < 0) return null;
    const rate = randomPlaybackRate(this.rng, options.pitchSpread ?? EVENT_SFX_PITCH_SPREAD);
    this.eventPlayCount += 1;
    this.lastEvent = name;
    this.lastEventRate = rate;

    const volume = Math.max(0, Math.min(1, options.volume ?? 0.7));
    if (this.muted || volume <= 0) return rate;

    this.startClip(this.moveCount + idx, volume, rate);
    return rate;
  }

  public playCastle(options: { volume?: number } = {}) { return this.playEventSound('castle', options); }
  public playCheck(options: { volume?: number } = {}) { return this.playEventSound('check', options); }
  public playCheckmate(options: { volume?: number } = {}) { return this.playEventSound('checkmate', options); }
  public playPromote(options: { volume?: number } = {}) { return this.playEventSound('promote', options); }
  public playDrag(options: { volume?: number } = {}) { return this.playEventSound('drag', options); }
  /**
   * Very quiet contact sound when pieces bump. The caller passes a strength-scaled volume
   * (about 0.12–0.2); this adds ±15% volume jitter and ±7% pitch on every play.
   */
  public playBump(options: { volume?: number } = {}) {
    const jitter = 1 + (this.rng() * 2 - 1) * BUMP_SFX_VOLUME_JITTER;
    return this.playEventSound('bump', {
      volume: (options.volume ?? 0.15) * jitter,
      pitchSpread: BUMP_SFX_PITCH_SPREAD,
    });
  }
  /** Randomly selects among the 4 break variations with randomized pitch on each shatter. */
  public playBreak(options: { volume?: number; pitchSpread?: number } = {}): number | null {
    if (this.breakCount === 0) return null;
    const breakIdx = this.pickNextBreakIndex();
    const rate = randomPlaybackRate(this.rng, options.pitchSpread ?? BREAK_SFX_PITCH_SPREAD);
    this.eventPlayCount += 1;
    this.lastEvent = 'break';
    this.lastEventRate = rate;
    this.lastBreakIndex = breakIdx;
    this.lastBreakFile = this.breakFiles[breakIdx] ?? null;

    if (this.muted) return rate;

    this.startClip(
      this.moveCount + this.eventNames.length + breakIdx,
      Math.max(0, Math.min(1, options.volume ?? BREAK_SFX_VOLUME)),
      rate
    );
    return rate;
  }
  /** Subtle weapon/stone contact ring played on capture impact. */
  public playClang(options: { volume?: number; pitchSpread?: number } = {}) {
    return this.playEventSound('clang', {
      volume: options.volume ?? CLANG_SFX_VOLUME,
      pitchSpread: options.pitchSpread ?? CLANG_SFX_PITCH_SPREAD,
    });
  }
  /** Preloaded and exposed, but intentionally not triggered anywhere in the game yet. */
  public playNotify(options: { volume?: number } = {}) { return this.playEventSound('notify', options); }

  private startClip(idx: number, volume: number, rate: number): void {
    const ctx = this.ensureAudioContext();
    if (ctx) {
      if (ctx.state === 'suspended') {
        ctx.resume().catch(() => {});
      }
      const buffer = this.decodedBuffers[idx];
      if (buffer) {
        try {
          const source = ctx.createBufferSource();
          source.buffer = buffer;
          source.playbackRate.value = rate;
          const gain = ctx.createGain();
          gain.gain.value = volume;
          source.connect(gain);
          gain.connect(ctx.destination);
          source.start(0);
          return;
        } catch {
          // Fall through to HTMLAudioElement
        }
      } else {
        void this.decodeLoadedBuffers();
      }
    }

    const baseAudio = this.htmlAudios[idx];
    if (baseAudio) {
      try {
        const instance = (baseAudio.cloneNode() as HTMLAudioElement) || baseAudio;
        instance.volume = volume;
        if (rate !== 1) instance.preservesPitch = false; // vary pitch, not just speed
        instance.playbackRate = rate;
        instance.currentTime = 0;
        instance.play().catch(() => {});
      } catch {
        // Ignore headless autoplay restrictions cleanly
      }
    }
  }

  public getStatus(): MoveSfxStatus {
    return {
      totalClips: this.moveCount,
      loadedCount: this.rawBuffers.slice(0, this.moveCount).filter(Boolean).length,
      decodedCount: this.decodedBuffers.slice(0, this.moveCount).filter(Boolean).length,
      playCount: this.playCount,
      lastPlayedIndex: this.lastPlayedIndex,
      lastPlayedFile: this.lastPlayedFile,
      muted: this.muted,
      eventClips: {
        total: this.eventNames.length + this.breakCount,
        loaded: this.rawBuffers.slice(this.moveCount).filter(Boolean).length,
        decoded: this.decodedBuffers.slice(this.moveCount).filter(Boolean).length,
      },
      eventPlayCount: this.eventPlayCount,
      lastEvent: this.lastEvent,
      lastEventRate: this.lastEventRate,
      breakClips: {
        total: this.breakCount,
        lastBreakIndex: this.lastBreakIndex,
        lastBreakFile: this.lastBreakFile,
      },
    };
  }
}
