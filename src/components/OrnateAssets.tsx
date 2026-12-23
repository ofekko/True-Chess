import React from 'react';
import {
  evalToWhiteShare,
  formatEval,
  type EvalSample,
  type PieceColor,
  type PieceType,
} from '../chess/stockfishProtocol';

export interface EvalHistoryPoint {
  ply: number;
  whiteCp: number | null;
  mate: number | null;
}

export interface EvalEventDetail {
  current: EvalSample | null;
  history: EvalHistoryPoint[];
  positionFen: string;
  ply: number;
}

/**
 * Global inline SVG sprite for the reusable double-bevel antique-bronze ticket frame.
 * Mounted once at the root of App.tsx.
 */
export function OrnateSvgSprite() {
  return (
    <svg
      width="0"
      height="0"
      style={{ position: 'absolute', width: 0, height: 0, overflow: 'hidden', pointerEvents: 'none' }}
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <symbol id="of-corner" viewBox="0 0 12 12">
          <path
            d="M0 0H12V2H10A8 8 0 0 1 2 10V12H0Z"
            fill="#120e0b"
          />
          <path
            d="M11 0.8A8.5 8.5 0 0 1 0.8 11"
            fill="none"
            stroke="var(--bronze-outer)"
            strokeWidth="1.2"
          />
          <path
            d="M11.5 3.6A6 6 0 0 1 3.6 11.5"
            fill="none"
            stroke="var(--gold)"
            strokeWidth="1"
            opacity="0.9"
          />
        </symbol>
      </defs>
    </svg>
  );
}

/**
 * Non-interactive double-bevel corner-notch overlay. Uses fixed 12x12 corner symbols so
 * concave notches stay crisp and undistorted at every aspect ratio (chips, cards, tall modals).
 */
export function OrnateFrame({ className = '' }: { className?: string }) {
  return (
    <span className={`ornate-frame${className ? ' ' + className : ''}`} aria-hidden="true">
      <svg className="ornate-corner ornate-corner-tl" viewBox="0 0 12 12" width="12" height="12" focusable="false">
        <use href="#of-corner" />
      </svg>
      <svg className="ornate-corner ornate-corner-tr" viewBox="0 0 12 12" width="12" height="12" focusable="false">
        <use href="#of-corner" />
      </svg>
      <svg className="ornate-corner ornate-corner-bl" viewBox="0 0 12 12" width="12" height="12" focusable="false">
        <use href="#of-corner" />
      </svg>
      <svg className="ornate-corner ornate-corner-br" viewBox="0 0 12 12" width="12" height="12" focusable="false">
        <use href="#of-corner" />
      </svg>
    </span>
  );
}

/**
 * Fixed-size 6x16 ogee finial tip (never stretched with card width).
 */
export function OgeeTip({ side }: { side: 'left' | 'right' }) {
  return (
    <svg
      className={`ogee-tip ogee-tip-${side}`}
      viewBox="0 0 6 16"
      width="6"
      height="16"
      aria-hidden="true"
      focusable="false"
    >
      {side === 'left' ? (
        <>
          <path
            d="M6 1C3.2 1.8 2.4 5.2 0.8 8C2.4 10.8 3.2 14.2 6 15Z"
            fill="var(--espresso)"
            stroke="var(--bronze-outer)"
            strokeWidth="1"
          />
          <path
            d="M6 3.5C4.2 4.3 3.4 6.2 2.2 8C3.4 9.8 4.2 11.7 6 12.5"
            fill="none"
            stroke="var(--gold)"
            strokeWidth="0.85"
            opacity="0.9"
          />
        </>
      ) : (
        <>
          <path
            d="M0 1C2.8 1.8 3.6 5.2 5.2 8C3.6 10.8 2.8 14.2 0 15Z"
            fill="var(--espresso)"
            stroke="var(--bronze-outer)"
            strokeWidth="1"
          />
          <path
            d="M0 3.5C1.8 4.3 2.6 6.2 3.8 8C2.6 9.8 1.8 11.7 0 12.5"
            fill="none"
            stroke="var(--gold)"
            strokeWidth="0.85"
            opacity="0.9"
          />
        </>
      )}
    </svg>
  );
}

/**
 * Custom inline SVG chess piece silhouettes (24x24 viewBox).
 * Ivory tone: #f3ebd9 fill with 0.75px #6b5432 stroke.
 * Obsidian tone: #2a221c fill with 0.75px #8a6a3c stroke so dark pieces read cleanly on espresso.
 */
export function ChessPieceSilhouette({
  piece,
  tone,
  size = 14,
  className = '',
}: {
  piece: PieceType;
  tone: 'ivory' | 'obsidian';
  size?: number;
  className?: string;
}) {
  const fill = tone === 'ivory' ? '#f3ebd9' : '#2a221c';
  const stroke = tone === 'ivory' ? '#6b5432' : '#8a6a3c';
  const sw = 0.85;

  return (
    <svg
      className={`piece-silhouette tone-${tone}${className ? ' ' + className : ''}`}
      viewBox="0 0 24 24"
      width={size}
      height={size}
      aria-hidden="true"
      focusable="false"
    >
      {piece === 'king' && (
        <g fill={fill} stroke={stroke} strokeWidth={sw} strokeLinejoin="round" strokeLinecap="round">
          <path d="M12 2.2v3.6M10.2 4h3.6" fill="none" stroke={stroke} strokeWidth="1.2" />
          <path d="M12 2.2v3.6M10.2 4h3.6" fill="none" stroke={fill} strokeWidth="0.8" />
          <path d="M8.4 8.2c-1.4 0-2.6 1.1-2.6 2.6 0 1.8 1.4 3.5 2.4 5.2h7.6c1-1.7 2.4-3.4 2.4-5.2 0-1.5-1.2-2.6-2.6-2.6-1.3 0-2.4.7-3.6 1.8-1.2-1.1-2.3-1.8-3.6-1.8Z" />
          <path d="M7.5 16h9l.8 2.2H6.7L7.5 16Z" />
          <rect x="5.8" y="18.2" width="12.4" height="2.6" rx="1" />
        </g>
      )}
      {piece === 'queen' && (
        <g fill={fill} stroke={stroke} strokeWidth={sw} strokeLinejoin="round" strokeLinecap="round">
          <circle cx="5.2" cy="7.2" r="1.2" />
          <circle cx="8.6" cy="5.4" r="1.2" />
          <circle cx="12" cy="4.4" r="1.3" />
          <circle cx="15.4" cy="5.4" r="1.2" />
          <circle cx="18.8" cy="7.2" r="1.2" />
          <path d="M5.6 8.4l2.4 7.6h8l2.4-7.6-3.4 3.1L12 6.2l-3 5.3-3.4-3.1Z" />
          <path d="M7.6 16h8.8l.7 2.2H6.9l.7-2.2Z" />
          <rect x="5.8" y="18.2" width="12.4" height="2.6" rx="1" />
        </g>
      )}
      {piece === 'rook' && (
        <g fill={fill} stroke={stroke} strokeWidth={sw} strokeLinejoin="round" strokeLinecap="round">
          <path d="M6.4 4.5h2.6v2.2h1.7V4.5h2.6v2.2H15V4.5h2.6v4.6l-1.4 1.3v5.6H7.8v-5.6L6.4 9.1V4.5Z" />
          <path d="M7.4 16h9.2l.8 2.2H6.6l.8-2.2Z" />
          <rect x="5.6" y="18.2" width="12.8" height="2.6" rx="1" />
        </g>
      )}
      {piece === 'bishop' && (
        <g fill={fill} stroke={stroke} strokeWidth={sw} strokeLinejoin="round" strokeLinecap="round">
          <circle cx="12" cy="4.3" r="1.4" />
          <path d="M12 6c-2.6 1.5-4.1 4.1-4.1 6.7 0 1.4.6 2.5 1.3 3.3h5.6c.7-.8 1.3-1.9 1.3-3.3C16.1 10.1 14.6 7.5 12 6Z" />
          <path d="M10.4 10.6h3.2M12 9v3.2" fill="none" stroke={stroke} strokeWidth="0.9" />
          <path d="M8.1 16h7.8l.8 2.2H7.3l.8-2.2Z" />
          <rect x="6" y="18.2" width="12" height="2.6" rx="1" />
        </g>
      )}
      {piece === 'knight' && (
        <g fill={fill} stroke={stroke} strokeWidth={sw} strokeLinejoin="round" strokeLinecap="round">
          <path d="M8.6 16c.1-2.1 1.4-3.6 2.2-4.7-1.1.4-2.2.7-3.4.5-.8-.2-1.4-.9-1.2-1.7.3-1.1 1.5-2.1 2.4-3.2.5-.6.9-1.4 1.2-2.2.9-.4 1.8-.3 2.5.4.8-.6 2.2-.3 3.2.6 1.5 1.4 2.3 3.7 2.1 6.4-.1 1.6-.6 2.8-1.2 3.9H8.6Z" />
          <circle cx="10.2" cy="8.1" r="0.65" fill={stroke} stroke="none" />
          <path d="M7.6 16h9l.8 2.2H6.8l.8-2.2Z" />
          <rect x="5.8" y="18.2" width="12.4" height="2.6" rx="1" />
        </g>
      )}
      {piece === 'pawn' && (
        <g fill={fill} stroke={stroke} strokeWidth={sw} strokeLinejoin="round" strokeLinecap="round">
          <circle cx="12" cy="7.6" r="2.9" />
          <path d="M9.4 11.2h5.2c-.5 1.5.5 3.3 1.4 4.8H8c.9-1.5 1.9-3.3 1.4-4.8Z" />
          <path d="M7.5 16h9l.8 2.2H6.7l.8-2.2Z" />
          <rect x="5.8" y="18.2" width="12.4" height="2.6" rx="1" />
        </g>
      )}
    </svg>
  );
}

/**
 * Crisp inline warm-gold SVG crown for #checkmate-crown (zero raw emojis).
 */
export function CheckmateCrownSvg() {
  return (
    <svg
      className="checkmate-crown-svg"
      viewBox="0 0 48 40"
      width="44"
      height="36"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <linearGradient id="tc-crown-gold" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#f5e2b5" />
          <stop offset="55%" stopColor="#d7b579" />
          <stop offset="100%" stopColor="#8a6a3c" />
        </linearGradient>
      </defs>
      <circle cx="7" cy="12" r="2.5" fill="url(#tc-crown-gold)" />
      <circle cx="15.5" cy="8.5" r="2.5" fill="url(#tc-crown-gold)" />
      <circle cx="24" cy="6" r="3" fill="url(#tc-crown-gold)" />
      <circle cx="32.5" cy="8.5" r="2.5" fill="url(#tc-crown-gold)" />
      <circle cx="41" cy="12" r="2.5" fill="url(#tc-crown-gold)" />
      <path
        d="M7.5 14.5L11.5 29H36.5L40.5 14.5L32.8 21.2L24 10L15.2 21.2L7.5 14.5Z"
        fill="url(#tc-crown-gold)"
        stroke="#5a4528"
        strokeWidth="1.2"
        strokeLinejoin="round"
      />
      <rect
        x="10"
        y="29.5"
        width="28"
        height="5"
        rx="2"
        fill="url(#tc-crown-gold)"
        stroke="#5a4528"
        strokeWidth="1.2"
      />
      <line x1="14" y1="32" x2="34" y2="32" stroke="#18130f" strokeWidth="1" opacity="0.5" />
    </svg>
  );
}

/**
 * Mobile dock arched King Crest medallion + flanking bronze scroll curls.
 */
export function DockKingCrest() {
  return (
    <div className="dock-king-crest" aria-hidden="true">
      <svg
        className="dock-crest-curls"
        viewBox="0 0 88 18"
        width="88"
        height="18"
        focusable="false"
      >
        <path
          d="M2 15C10 15 16 11 22 6C19 10 15 12 10 12.5"
          fill="none"
          stroke="var(--gold)"
          strokeWidth="1.25"
          strokeLinecap="round"
          opacity="0.85"
        />
        <path
          d="M86 15C78 15 72 11 66 6C69 10 73 12 78 12.5"
          fill="none"
          stroke="var(--gold)"
          strokeWidth="1.25"
          strokeLinecap="round"
          opacity="0.85"
        />
      </svg>
      <div className="dock-crest-medallion">
        <ChessPieceSilhouette piece="king" tone="ivory" size={24} />
      </div>
    </div>
  );
}

/**
 * Inline captured silhouettes row for a player card (pieces captured BY that side,
 * drawn in the opponent's piece tone).
 */
export function CapturedPiecesRow({
  pieces,
  victimColor,
  materialLead,
  fallbackCount,
  maxVisible = 7,
}: {
  pieces: PieceType[];
  victimColor: PieceColor;
  materialLead: number;
  fallbackCount: number;
  maxVisible?: number;
}) {
  const tone: 'ivory' | 'obsidian' = victimColor === 'w' ? 'ivory' : 'obsidian';
  const hasRealList = pieces.length > 0;
  const visible = hasRealList ? pieces.slice(0, maxVisible) : [];
  const overflow = hasRealList && pieces.length > maxVisible ? pieces.length - maxVisible : 0;

  if (!hasRealList && fallbackCount <= 0 && materialLead <= 0) {
    return null;
  }

  return (
    <span className="strip-captured-row">
      {hasRealList ? (
        <span className="captured-silhouettes" aria-label={`${pieces.length} captured pieces`}>
          {visible.map((p, idx) => {
            const prevSame = idx > 0 && visible[idx - 1] === p;
            return (
              <span
                key={`${p}-${idx}`}
                className={`cap-icon-wrap ${prevSame ? 'is-same-group' : idx > 0 ? 'is-new-group' : ''}`}
              >
                <ChessPieceSilhouette piece={p} tone={tone} size={14} />
              </span>
            );
          })}
          {overflow > 0 && <span className="cap-overflow">+{overflow}</span>}
        </span>
      ) : fallbackCount > 0 ? (
        <span className="strip-captured-fallback">×{fallbackCount}</span>
      ) : null}
      {materialLead > 0 && <span className="strip-material">+{materialLead}</span>}
    </span>
  );
}

/**
 * SVG evaluation sparkline (both mini 64x22 for player card and full chart for #eval-panel).
 */
export function EvalSparkline({
  history,
  variant = 'mini',
}: {
  history: EvalHistoryPoint[];
  variant?: 'mini' | 'panel';
}) {
  const width = variant === 'mini' ? 64 : 244;
  const height = variant === 'mini' ? 22 : 96;
  const padX = variant === 'mini' ? 2 : 6;
  const padY = variant === 'mini' ? 3 : 8;
  const innerW = width - padX * 2;
  const innerH = height - padY * 2;

  const valid = history.filter(
    (pt) => typeof pt.whiteCp === 'number' || typeof pt.mate === 'number'
  );

  if (valid.length < 2) {
    if (variant === 'mini') {
      return (
        <svg
          className="eval-sparkline-mini is-empty"
          viewBox={`0 0 ${width} ${height}`}
          width={width}
          height={height}
          aria-hidden="true"
          focusable="false"
        >
          <line
            x1={padX}
            y1={height / 2}
            x2={width - padX}
            y2={height / 2}
            stroke="var(--bronze)"
            strokeWidth="1"
            strokeDasharray="2 3"
            opacity="0.45"
          />
        </svg>
      );
    }
    return (
      <div className="eval-panel-empty">No engine evaluation yet</div>
    );
  }

  const points = valid.map((pt, idx) => {
    const share = evalToWhiteShare({ whiteCp: pt.whiteCp, mate: pt.mate }); // 4..96
    const x = padX + (idx / Math.max(1, valid.length - 1)) * innerW;
    const y = padY + ((100 - share) / 100) * innerH;
    return { x, y };
  });

  const lineD = points.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
  const areaD =
    variant === 'panel'
      ? `${lineD} L${points[points.length - 1].x.toFixed(1)} ${(height - padY).toFixed(1)} L${points[0].x.toFixed(1)} ${(height - padY).toFixed(1)} Z`
      : '';
  const gradId = variant === 'panel' ? 'tc-eval-grad' : undefined;

  return (
    <svg
      className={`eval-sparkline-${variant}`}
      viewBox={`0 0 ${width} ${height}`}
      width={width}
      height={height}
      aria-hidden="true"
      focusable="false"
    >
      {variant === 'panel' && (
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#e2c082" stopOpacity="0.28" />
            <stop offset="100%" stopColor="#e2c082" stopOpacity="0" />
          </linearGradient>
        </defs>
      )}
      <line
        x1={padX}
        y1={height / 2}
        x2={width - padX}
        y2={height / 2}
        stroke="var(--bronze)"
        strokeWidth="0.75"
        opacity="0.45"
      />
      {variant === 'panel' && (
        <line
          x1={width / 2}
          y1={padY}
          x2={width / 2}
          y2={height - padY}
          stroke="var(--bronze)"
          strokeWidth="0.75"
          opacity="0.28"
        />
      )}
      {variant === 'panel' && areaD && <path d={areaD} fill={`url(#${gradId})`} />}
      <path
        d={lineD}
        fill="none"
        stroke="var(--gold-hi)"
        strokeWidth={variant === 'mini' ? 1.25 : 1.5}
        strokeLinejoin="round"
        strokeLinecap="round"
      />
    </svg>
  );
}

/**
 * Vertical Stockfish Evaluation Bar (#eval-bar).
 * White share fills from bottom when White is at the bottom, and from top when Black is at the bottom.
 * Always pointer-events: none so it never intercepts board taps.
 */
export function EvalBar({
  evalState,
  bottomSide,
  visible,
}: {
  evalState: EvalEventDetail;
  bottomSide: PieceColor;
  visible: boolean;
}) {
  if (!visible) return null;

  const current = evalState.current;
  const hasEval = Boolean(
    current && (typeof current.whiteCp === 'number' || typeof current.mate === 'number')
  );
  const stm: PieceColor =
    evalState.positionFen.trim().split(/\s+/)[1] === 'b' ? 'b' : 'w';
  const whiteShare = hasEval ? evalToWhiteShare(current, stm) : 50;
  const badgeText = hasEval ? formatEval(current) : '—';

  // Boundary position from top (in %):
  // If White is at the bottom, White fills from bottom up (whiteShare%), so boundary is at (100 - whiteShare)% from top.
  // If Black is at the bottom, White fills from top down (whiteShare%), so boundary is at whiteShare% from top.
  const boundaryFromTop = hasEval
    ? bottomSide === 'w'
      ? 100 - whiteShare
      : whiteShare
    : 50;
  const clampedTop = Math.max(8, Math.min(92, boundaryFromTop));

  return (
    <>
      <div
        id="eval-bar"
        className={`eval-bar ${hasEval ? 'has-eval' : 'is-unknown'} ${bottomSide === 'b' ? 'is-flipped' : ''}`}
        aria-hidden="true"
      >
        <div className="eval-bar-track">
          {hasEval ? (
            <div
              className="eval-bar-white-fill"
              style={{ height: `${whiteShare.toFixed(1)}%` }}
            />
          ) : (
            <div className="eval-bar-unknown-midline" />
          )}
        </div>
        <div className="eval-bar-badge" style={{ top: `${clampedTop.toFixed(1)}%` }}>
          {badgeText}
        </div>
      </div>
      <span className="sr-only" aria-live="polite">
        {hasEval ? `Engine evaluation ${badgeText}` : 'Engine evaluation unavailable'}
      </span>
    </>
  );
}

/**
 * Expanded Engine Evaluation + Captured Pieces card (#eval-panel).
 */
export function EvalPanel({
  evalState,
  byWhite,
  byBlack,
  topSide,
  onClose,
  inline = false,
}: {
  evalState: EvalEventDetail;
  byWhite: PieceType[];
  byBlack: PieceType[];
  topSide: PieceColor;
  onClose?: () => void;
  inline?: boolean;
}) {
  const scoreText = formatEval(evalState.current);
  const topCaptured = topSide === 'w' ? byWhite : byBlack;
  const bottomCaptured = topSide === 'w' ? byBlack : byWhite;
  const topVictimColor: PieceColor = topSide === 'w' ? 'b' : 'w';
  const bottomVictimColor: PieceColor = topSide === 'w' ? 'w' : 'b';

  return (
    <section
      id={inline ? undefined : 'eval-panel'}
      className={`eval-panel ornate ${inline ? 'eval-panel-inline' : 'plate-elev'}`}
      aria-label="Engine Evaluation"
      onPointerDown={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
    >
      <OrnateFrame />
      <div className="eval-panel-header">
        <span className="eval-panel-title">Engine Evaluation</span>
        {onClose && !inline && (
          <button
            type="button"
            className="eval-panel-close"
            onClick={onClose}
            aria-label="Close Engine Evaluation"
          >
            ✕
          </button>
        )}
      </div>
      <div className="eval-panel-chart">
        <EvalSparkline history={evalState.history} variant="panel" />
      </div>
      <div className={`eval-panel-score ${evalState.current ? '' : 'is-unknown'}`}>
        {scoreText}
      </div>

      <div className="eval-panel-divider" aria-hidden="true" />

      <div className="eval-panel-captured">
        <div className="eval-panel-subhead">Captured Pieces</div>
        <div className="eval-captured-row">
          {topCaptured.length > 0 ? (
            topCaptured.map((p, i) => (
              <ChessPieceSilhouette
                key={`top-${p}-${i}`}
                piece={p}
                tone={topVictimColor === 'w' ? 'ivory' : 'obsidian'}
                size={16}
              />
            ))
          ) : (
            <span className="eval-captured-none">—</span>
          )}
        </div>
        <div className="eval-captured-hairline" aria-hidden="true" />
        <div className="eval-captured-row">
          {bottomCaptured.length > 0 ? (
            bottomCaptured.map((p, i) => (
              <ChessPieceSilhouette
                key={`bot-${p}-${i}`}
                piece={p}
                tone={bottomVictimColor === 'w' ? 'ivory' : 'obsidian'}
                size={16}
              />
            ))
          ) : (
            <span className="eval-captured-none">—</span>
          )}
        </div>
      </div>
    </section>
  );
}
