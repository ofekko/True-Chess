/**
 * Pure helpers for parsing mirrored HUD state (captured counts, material advantage,
 * move count badge) and resolving player-strip orientation & labels.
 */

export type HudGameMode = 'single' | 'local' | 'multi';
export type HudSideColor = 'w' | 'b';

export interface CapturedCounts {
  white: number;
  black: number;
}

export interface MaterialAdvantageState {
  side: 'w' | 'b' | 'even';
  value: number;
}

export interface PlayerStripLabels {
  whiteLabel: string;
  blackLabel: string;
}

/**
 * Parses engine text from #captured-tray ("Captured — White: N | Black: M").
 * Returns null if the format is unrecognized so callers can fall back to raw text.
 */
export function parseCapturedTrayText(text: string | null | undefined): CapturedCounts | null {
  if (!text) return null;
  const match = text.match(/White:\s*(\d+)\s*\|\s*Black:\s*(\d+)/i);
  if (!match) return null;
  return {
    white: Number.parseInt(match[1], 10),
    black: Number.parseInt(match[2], 10),
  };
}

/**
 * Parses engine text & classes from #material-advantage ("Material: White +3" | "Material: Even").
 */
export function parseMaterialAdvantage(
  text: string | null | undefined,
  classes: Iterable<string> | { contains(token: string): boolean } | null | undefined
): MaterialAdvantageState {
  const hasClass = (token: string): boolean => {
    if (!classes) return false;
    if (typeof (classes as { contains?: unknown }).contains === 'function') {
      return (classes as { contains(t: string): boolean }).contains(token);
    }
    for (const c of classes as Iterable<string>) {
      if (c === token) return true;
    }
    return false;
  };

  const numMatch = text ? text.match(/\+(\d+)/) : null;
  const value = numMatch ? Number.parseInt(numMatch[1], 10) : 0;

  if (hasClass('adv-white') && value > 0) return { side: 'w', value };
  if (hasClass('adv-black') && value > 0) return { side: 'b', value };

  // Fallback to text parsing if classes are absent
  if (text && value > 0) {
    if (/White\s*\+/i.test(text)) return { side: 'w', value };
    if (/Black\s*\+/i.test(text)) return { side: 'b', value };
  }

  return { side: 'even', value: 0 };
}

/**
 * Resolves which color strip sits at the bottom ("you") of the HUD.
 * Local pass & play and AI-vs-AI always put White at the bottom.
 */
export function resolveBottomSide(
  gameMode: HudGameMode,
  playerColor: HudSideColor,
  aiSelfPlay: boolean
): HudSideColor {
  if (gameMode === 'local' || aiSelfPlay) return 'w';
  return playerColor === 'b' ? 'b' : 'w';
}

/**
 * Derives display labels for White and Black player strips from current mode & side.
 */
export function resolvePlayerStripLabels(opts: {
  gameMode: HudGameMode;
  playerColor: HudSideColor;
  aiSelfPlay: boolean;
}): PlayerStripLabels {
  if (opts.aiSelfPlay) {
    return { whiteLabel: 'White · AI', blackLabel: 'Black · AI' };
  }
  if (opts.gameMode === 'local') {
    return { whiteLabel: 'White', blackLabel: 'Black' };
  }
  if (opts.gameMode === 'multi') {
    return opts.playerColor === 'w'
      ? { whiteLabel: 'You · White', blackLabel: 'Opponent · Black' }
      : { whiteLabel: 'Opponent · White', blackLabel: 'You · Black' };
  }
  // single player vs Stockfish
  return opts.playerColor === 'w'
    ? { whiteLabel: 'You · White', blackLabel: 'Stockfish · Black' }
    : { whiteLabel: 'Stockfish · White', blackLabel: 'You · Black' };
}

/**
 * Extracts move count integer from #move-history-count text ("0 moves", "1 move", "24 moves").
 */
export function parseMoveCountBadge(text: string | null | undefined): number {
  if (!text) return 0;
  const match = text.match(/(\d+)/);
  return match ? Number.parseInt(match[1], 10) : 0;
}
