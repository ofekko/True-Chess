import {
  buildSearchCommands,
  DifficultyId,
  normalizeDifficultyId,
  ParsedUciMove,
  parseUciMove,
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
  depth?: number;
  scoreCp?: number;
  mateIn?: number;
}

interface PendingSearch {
  id: number;
  cancelled: boolean;
  resolve: (result: StockfishSearchResult | null) => void;
  timer: ReturnType<typeof setTimeout>;
  lastDepth?: number;
  lastScoreCp?: number;
  lastMateIn?: number;
}

const WORKER_SCRIPT_PATH = 'assets/stockfish/stockfish-19-lite-single.js';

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
      const depthMatch = /\bdepth\s+(\d+)/.exec(line);
      if (depthMatch) {
        this.activeSearch.lastDepth = Number(depthMatch[1]);
      }
      const cpMatch = /\bscore\s+cp\s+(-?\d+)/.exec(line);
      if (cpMatch) {
        this.activeSearch.lastScoreCp = Number(cpMatch[1]);
        this.activeSearch.lastMateIn = undefined;
      }
      const mateMatch = /\bscore\s+mate\s+(-?\d+)/.exec(line);
      if (mateMatch) {
        this.activeSearch.lastMateIn = Number(mateMatch[1]);
        this.activeSearch.lastScoreCp = undefined;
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
        search.resolve(null);
        return;
      }

      const token = line.split(/\s+/)[1];
      const parsed = parseUciMove(token);
      if (!parsed) {
        search.resolve(null);
        return;
      }

      search.resolve({
        uci: token,
        move: parsed,
        engine: 'stockfish-19-lite',
        depth: search.lastDepth,
        scoreCp: search.lastScoreCp,
        mateIn: search.lastMateIn,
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
      prev.resolve(null);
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
    timeoutMs = 3500
  ): Promise<StockfishSearchResult | null> {
    const requestTicket = ++this.searchCounter;

    // Cancel any currently running search immediately so stale moves never leak.
    if (this.activeSearch) {
      const prev = this.activeSearch;
      this.activeSearch = null;
      prev.cancelled = true;
      clearTimeout(prev.timer);
      this.discardingStoppedBestmove = true;
      this.worker?.postMessage('stop');
      prev.resolve(null);
    }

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
          cancelled: false,
          resolve,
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
