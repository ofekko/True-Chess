import {
  buildAnalysisCommands,
  buildSearchCommands,
  DifficultyId,
  normalizeDifficultyId,
  ParsedInfoScore,
  ParsedUciMove,
  parseInfoScore,
  parseUciMove,
  PieceColor,
} from './stockfishProtocol';

export type StockfishStatus =
  | 'uninitialized'
  | 'initializing'
  | 'ready'
  | 'thinking'
  | 'unavailable';

export interface StockfishSearchResult {
  uci: string;
  move: ParsedUciMove;
  engine: 'stockfish-19-lite';
  fen: string;
  stm: PieceColor;
  depth?: number;
  scoreCp?: number;
  mateIn?: number;
  exactScoreCp?: number;
  exactMateIn?: number;
  exactDepth?: number;
}

export interface StockfishAnalysisResult {
  fen: string;
  stm: PieceColor;
  depth: number;
  exactScoreCp: number | null;
  exactMateIn: number | null;
}

export interface AnalyzePositionOptions {
  depth?: number;
  movetimeMs?: number;
  timeoutMs?: number;
  onInfo?: (info: ParsedInfoScore, searchId: number) => void;
}

interface PendingSearch {
  id: number;
  kind: 'move' | 'analysis';
  fen: string;
  stm: PieceColor;
  cancelled: boolean;
  resolveMove?: (result: StockfishSearchResult | null) => void;
  resolveAnalysis?: (result: StockfishAnalysisResult | null) => void;
  onInfo?: (info: ParsedInfoScore, searchId: number) => void;
  timer: ReturnType<typeof setTimeout>;
  lastDepth?: number;
  lastScoreCp?: number;
  lastMateIn?: number;
  exactDepth?: number;
  exactScoreCp?: number;
  exactMateIn?: number;
}

const WORKER_SCRIPT_PATH = 'assets/stockfish/stockfish-19-lite-single.js';

function extractStmFromFen(fen: string): PieceColor {
  const parts = fen.trim().split(/\s+/);
  return parts[1] === 'b' ? 'b' : 'w';
}

export class StockfishClient {
  private worker: Worker | null = null;
  private status: StockfishStatus = 'uninitialized';
  private initPromise: Promise<boolean> | null = null;
  private readyWaiters: Array<(ok: boolean) => void> = [];
  private awaitingUciOk = false;
  private awaitingReadyOk = false;
  private searchCounter = 0;
  private activeSearch: PendingSearch | null = null;
  private discardingStoppedBestmove = false;
  private searchQueue: Promise<void> = Promise.resolve();
  private onStatusChange?: (status: StockfishStatus) => void;

  constructor(onStatusChange?: (status: StockfishStatus) => void) {
    this.onStatusChange = onStatusChange;
  }

  private setStatus(next: StockfishStatus) {
    if (this.status === next) return;
    this.status = next;
    this.onStatusChange?.(next);
  }

  public getStatus(): StockfishStatus {
    return this.status;
  }

  public init(): Promise<boolean> {
    if (this.status === 'ready' || this.status === 'thinking') {
      return Promise.resolve(true);
    }
    if (this.status === 'unavailable') {
      return Promise.resolve(false);
    }
    if (this.initPromise) {
      return this.initPromise;
    }
    if (typeof Worker === 'undefined') {
      this.setStatus('unavailable');
      return Promise.resolve(false);
    }

    this.setStatus('initializing');
    this.initPromise = new Promise<boolean>((resolve) => {
      let settled = false;
      const finishInit = (ok: boolean) => {
        if (settled) return;
        settled = true;
        clearTimeout(startupTimeout);
        if (!ok) {
          this.setStatus('unavailable');
          this.terminateWorker();
        } else {
          this.setStatus('ready');
        }
        resolve(ok);
      };

      const startupTimeout = setTimeout(() => {
        finishInit(false);
      }, 10000);

      try {
        const base =
          (typeof import.meta !== 'undefined' && (import.meta as { env?: { BASE_URL?: string } }).env?.BASE_URL) ||
          './';
        const normalizedBase = base.endsWith('/') ? base : `${base}/`;
        const workerUrl = `${normalizedBase}${WORKER_SCRIPT_PATH}`;
        const worker = new Worker(workerUrl);
        this.worker = worker;

        worker.onmessage = (ev: MessageEvent) => {
          const raw = typeof ev.data === 'string' ? ev.data : String(ev.data ?? '');
          const lines = raw.split(/\r?\n/);
          for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed) continue;
            this.handleEngineLine(trimmed, finishInit);
          }
        };

        worker.onerror = () => {
          finishInit(false);
        };

        this.awaitingUciOk = true;
        worker.postMessage('uci');
      } catch {
        finishInit(false);
      }
    });

    return this.initPromise;
  }

  private resolveCancelled(search: PendingSearch) {
    if (search.kind === 'move') {
      search.resolveMove?.(null);
    } else {
      search.resolveAnalysis?.(null);
    }
  }

  private handleEngineLine(line: string, finishInit?: (ok: boolean) => void) {
    if (line === 'uciok') {
      this.awaitingUciOk = false;
      this.awaitingReadyOk = true;
      this.worker?.postMessage('isready');
      return;
    }

    if (line === 'readyok') {
      this.awaitingReadyOk = false;
      this.discardingStoppedBestmove = false;
      if (this.status === 'initializing' && finishInit) {
        finishInit(true);
      }
      const waiters = this.readyWaiters.splice(0, this.readyWaiters.length);
      for (const w of waiters) w(true);
      return;
    }

    if (line.startsWith('info ') && this.activeSearch && !this.activeSearch.cancelled) {
      const parsed = parseInfoScore(line);
      if (!parsed || parsed.multipv !== 1) return;

      if (typeof parsed.depth === 'number') {
        this.activeSearch.lastDepth = parsed.depth;
      }
      // Always track last score for existing AI stalemate responder logic.
      if (typeof parsed.cp === 'number') {
        this.activeSearch.lastScoreCp = parsed.cp;
        this.activeSearch.lastMateIn = undefined;
      } else if (typeof parsed.mate === 'number') {
        this.activeSearch.lastMateIn = parsed.mate;
        this.activeSearch.lastScoreCp = undefined;
      }

      // Only record exact (non-bound) scores for UI evaluation display.
      if (!parsed.bound) {
        if (typeof parsed.depth === 'number') {
          this.activeSearch.exactDepth = parsed.depth;
        }
        if (typeof parsed.cp === 'number') {
          this.activeSearch.exactScoreCp = parsed.cp;
          this.activeSearch.exactMateIn = undefined;
        } else if (typeof parsed.mate === 'number') {
          this.activeSearch.exactMateIn = parsed.mate;
          this.activeSearch.exactScoreCp = undefined;
        }
        this.activeSearch.onInfo?.(parsed, this.activeSearch.id);
      }
      return;
    }

    if (line.startsWith('bestmove ')) {
      if (this.discardingStoppedBestmove) {
        this.discardingStoppedBestmove = false;
        return;
      }
      const search = this.activeSearch;
      if (!search) return;

      this.activeSearch = null;
      clearTimeout(search.timer);
      if (this.status === 'thinking') {
        this.setStatus('ready');
      }

      if (search.cancelled) {
        this.resolveCancelled(search);
        return;
      }

      if (search.kind === 'analysis') {
        const hasExact =
          typeof search.exactScoreCp === 'number' || typeof search.exactMateIn === 'number';
        if (!hasExact) {
          search.resolveAnalysis?.(null);
          return;
        }
        search.resolveAnalysis?.({
          fen: search.fen,
          stm: search.stm,
          depth: search.exactDepth ?? search.lastDepth ?? 0,
          exactScoreCp: typeof search.exactScoreCp === 'number' ? search.exactScoreCp : null,
          exactMateIn: typeof search.exactMateIn === 'number' ? search.exactMateIn : null,
        });
        return;
      }

      const token = line.split(/\s+/)[1];
      const parsed = parseUciMove(token);
      if (!parsed) {
        search.resolveMove?.(null);
        return;
      }

      search.resolveMove?.({
        uci: token,
        move: parsed,
        engine: 'stockfish-19-lite',
        fen: search.fen,
        stm: search.stm,
        depth: search.lastDepth,
        scoreCp: search.lastScoreCp,
        mateIn: search.lastMateIn,
        exactScoreCp: search.exactScoreCp,
        exactMateIn: search.exactMateIn,
        exactDepth: search.exactDepth,
      });
    }
  }

  private waitForReady(timeoutMs = 3000): Promise<boolean> {
    if (!this.worker || this.status === 'unavailable') {
      return Promise.resolve(false);
    }
    return new Promise<boolean>((resolve) => {
      let settled = false;
      const done = (ok: boolean) => {
        if (settled) return;
        settled = true;
        clearTimeout(t);
        resolve(ok);
      };
      const t = setTimeout(() => done(false), timeoutMs);
      this.readyWaiters.push(done);
      if (!this.awaitingUciOk && !this.awaitingReadyOk) {
        this.awaitingReadyOk = true;
        this.worker?.postMessage('isready');
      }
    });
  }

  public cancelPendingSearch() {
    this.searchCounter += 1;
    if (this.activeSearch) {
      const prev = this.activeSearch;
      this.activeSearch = null;
      prev.cancelled = true;
      clearTimeout(prev.timer);
      this.discardingStoppedBestmove = true;
      this.worker?.postMessage('stop');
      this.resolveCancelled(prev);
      if (this.status === 'thinking') {
        this.setStatus('ready');
      }
    }
  }

  public newGame() {
    this.cancelPendingSearch();
    if (this.worker && (this.status === 'ready' || this.status === 'thinking')) {
      this.worker.postMessage('ucinewgame');
    }
  }

  public getBestMove(
    fen: string,
    difficultyId: DifficultyId,
    timeoutMs = 3500,
    onInfo?: (info: ParsedInfoScore, searchId: number) => void
  ): Promise<StockfishSearchResult | null> {
    const requestTicket = ++this.searchCounter;

    // Cancel any currently running search (move or background analysis) immediately.
    if (this.activeSearch) {
      const prev = this.activeSearch;
      this.activeSearch = null;
      prev.cancelled = true;
      clearTimeout(prev.timer);
      this.discardingStoppedBestmove = true;
      this.worker?.postMessage('stop');
      this.resolveCancelled(prev);
    }

    const stm = extractStmFromFen(fen);

    const run = async (): Promise<StockfishSearchResult | null> => {
      const initialized = await this.init();
      if (!initialized || !this.worker || requestTicket !== this.searchCounter) {
        return null;
      }

      // Drain any pending stop/bestmove via isready -> readyok before starting the new search.
      const ready = await this.waitForReady(Math.min(2500, timeoutMs));
      if (!ready || !this.worker || requestTicket !== this.searchCounter) {
        return null;
      }

      const normalizedDiff = normalizeDifficultyId(difficultyId);
      const commands = buildSearchCommands(fen, normalizedDiff);

      return new Promise<StockfishSearchResult | null>((resolve) => {
        const timer = setTimeout(() => {
          if (this.activeSearch && this.activeSearch.id === requestTicket) {
            this.activeSearch.cancelled = true;
            this.activeSearch = null;
            this.discardingStoppedBestmove = true;
            this.worker?.postMessage('stop');
            if (this.status === 'thinking') {
              this.setStatus('ready');
            }
            resolve(null);
          }
        }, timeoutMs);

        this.activeSearch = {
          id: requestTicket,
          kind: 'move',
          fen,
          stm,
          cancelled: false,
          resolveMove: resolve,
          onInfo,
          timer,
        };
        this.setStatus('thinking');

        for (const cmd of commands) {
          this.worker?.postMessage(cmd);
        }
      });
    };

    const next = this.searchQueue.then(run, run);
    this.searchQueue = next.then(
      () => undefined,
      () => undefined
    );
    return next;
  }

  /**
   * Lightweight full-strength background evaluation (D1) on the same worker.
   * Does not mutate AI difficulty permanently because getBestMove always sets
   * Skill Level, UCI_LimitStrength, and UCI_Elo explicitly via buildSearchCommands.
   */
  public analyzePosition(
    fen: string,
    options: AnalyzePositionOptions = {}
  ): Promise<StockfishAnalysisResult | null> {
    const depth = options.depth ?? 10;
    const movetimeMs = options.movetimeMs ?? 400;
    const timeoutMs = options.timeoutMs ?? 1500;
    const requestTicket = ++this.searchCounter;

    if (this.activeSearch) {
      const prev = this.activeSearch;
      this.activeSearch = null;
      prev.cancelled = true;
      clearTimeout(prev.timer);
      this.discardingStoppedBestmove = true;
      this.worker?.postMessage('stop');
      this.resolveCancelled(prev);
    }

    const stm = extractStmFromFen(fen);

    const run = async (): Promise<StockfishAnalysisResult | null> => {
      const initialized = await this.init();
      if (!initialized || !this.worker || requestTicket !== this.searchCounter) {
        return null;
      }

      const ready = await this.waitForReady(Math.min(1200, timeoutMs));
      if (!ready || !this.worker || requestTicket !== this.searchCounter) {
        return null;
      }

      const commands = buildAnalysisCommands(fen, depth, movetimeMs);

      return new Promise<StockfishAnalysisResult | null>((resolve) => {
        const timer = setTimeout(() => {
          if (this.activeSearch && this.activeSearch.id === requestTicket) {
            this.activeSearch.cancelled = true;
            this.activeSearch = null;
            this.discardingStoppedBestmove = true;
            this.worker?.postMessage('stop');
            resolve(null);
          }
        }, timeoutMs);

        this.activeSearch = {
          id: requestTicket,
          kind: 'analysis',
          fen,
          stm,
          cancelled: false,
          resolveAnalysis: resolve,
          onInfo: options.onInfo,
          timer,
        };

        for (const cmd of commands) {
          this.worker?.postMessage(cmd);
        }
      });
    };

    const next = this.searchQueue.then(run, run);
    this.searchQueue = next.then(
      () => undefined,
      () => undefined
    );
    return next;
  }

  private terminateWorker() {
    if (this.worker) {
      try {
        this.worker.terminate();
      } catch {
        // Ignore termination errors
      }
      this.worker = null;
    }
    const waiters = this.readyWaiters.splice(0, this.readyWaiters.length);
    for (const w of waiters) w(false);
  }

  public dispose() {
    this.cancelPendingSearch();
    this.terminateWorker();
    this.initPromise = null;
  }
}
