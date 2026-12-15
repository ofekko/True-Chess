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

export interface MoveSfxStatus {
  totalClips: number;
  loadedCount: number;
  decodedCount: number;
  playCount: number;
  lastPlayedIndex: number | null;
  lastPlayedFile: string | null;
  muted: boolean;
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
  private readonly pickNextIndex: () => number;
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

  constructor(files: readonly string[] = MOVE_SFX_FILES) {
    this.urls = files.map(resolveAssetUrl);
    this.pickNextIndex = createMoveSfxSelector(files.length);
    this.rawBuffers = Array.from({ length: files.length }, () => null);
    this.decodedBuffers = Array.from({ length: files.length }, () => null);
    this.htmlAudios = Array.from({ length: files.length }, () => null);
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
    if (this.urls.length === 0) return null;
    const idx = this.pickNextIndex();
    this.playCount += 1;
    this.lastPlayedIndex = idx;
    this.lastPlayedFile = MOVE_SFX_FILES[idx] ?? this.urls[idx] ?? null;

    if (this.muted) return idx;

    const volume = Math.max(0, Math.min(1, options.volume ?? 0.82));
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
          const gain = ctx.createGain();
          gain.gain.value = volume;
          source.connect(gain);
          gain.connect(ctx.destination);
          source.start(0);
          return idx;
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
        instance.currentTime = 0;
        instance.play().catch(() => {});
      } catch {
        // Ignore headless autoplay restrictions cleanly
      }
    }

    return idx;
  }

  public getStatus(): MoveSfxStatus {
    return {
      totalClips: this.urls.length,
      loadedCount: this.rawBuffers.filter(Boolean).length,
      decodedCount: this.decodedBuffers.filter(Boolean).length,
      playCount: this.playCount,
      lastPlayedIndex: this.lastPlayedIndex,
      lastPlayedFile: this.lastPlayedFile,
      muted: this.muted,
    };
  }
}
