import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { isSculptedFinishId } from './skins/skinRegistry';

export interface SkinSwatchOption {
  id: string;
  label: string;
}

function shortSkinLabel(option: SkinSwatchOption): string {
  return option.label.replace(/^Sculpted:\s*/i, '');
}

function previewClassForOption(id: string): string {
  if (id === 'classic') return 'is-classic-board';
  if (id === 'marble') return 'is-marble-piece';
  if (id === 'animated') return 'is-animated-piece';
  if (isSculptedFinishId(id)) return `is-sculpted is-finish-${id}`;
  return 'is-sculpted';
}

export default function SkinSwatchPicker({
  id,
  label,
  options,
  value,
  onChange,
  compact = false,
  disabled = false,
}: {
  id?: string;
  label: string;
  options: ReadonlyArray<SkinSwatchOption>;
  value: string;
  onChange: (nextId: string) => void;
  compact?: boolean;
  disabled?: boolean;
}) {
  const btnRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const rowRef = useRef<HTMLDivElement>(null);
  const [fadeLeft, setFadeLeft] = useState(false);
  const [fadeRight, setFadeRight] = useState(false);

  const updateScrollFade = useCallback(() => {
    const el = rowRef.current;
    if (!compact || !el) {
      setFadeLeft(false);
      setFadeRight(false);
      return;
    }
    const overflow = el.scrollWidth - el.clientWidth;
    if (overflow <= 2) {
      setFadeLeft(false);
      setFadeRight(false);
      return;
    }
    setFadeLeft(el.scrollLeft > 2);
    setFadeRight(el.scrollLeft < overflow - 2);
  }, [compact]);

  useEffect(() => {
    if (!compact) return;
    updateScrollFade();
    const el = rowRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(updateScrollFade);
    ro.observe(el);
    return () => ro.disconnect();
  }, [compact, updateScrollFade, options.length]);

  const handleKeyDown = (e: KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (disabled) return;
    let nextIndex = index;
    const cols = compact ? options.length : 3;
    if (e.key === 'ArrowRight') nextIndex = (index + 1) % options.length;
    else if (e.key === 'ArrowLeft') nextIndex = (index - 1 + options.length) % options.length;
    else if (e.key === 'ArrowDown' && !compact) nextIndex = Math.min(options.length - 1, index + cols);
    else if (e.key === 'ArrowUp' && !compact) nextIndex = Math.max(0, index - cols);
    else if (e.key === 'Home') nextIndex = 0;
    else if (e.key === 'End') nextIndex = options.length - 1;
    else return;

    e.preventDefault();
    const target = options[nextIndex];
    if (target) {
      onChange(target.id);
      btnRefs.current[nextIndex]?.focus();
    }
  };

  const fadeClass = compact
    ? fadeLeft && fadeRight
      ? ' has-fade-both'
      : fadeRight
        ? ' has-fade-right'
        : fadeLeft
          ? ' has-fade-left'
          : ''
    : '';

  return (
    <div
      ref={rowRef}
      id={id}
      role="radiogroup"
      aria-label={label}
      className={(compact ? 'skin-swatch-row' : 'skin-swatch-grid') + fadeClass}
      onScroll={compact ? updateScrollFade : undefined}
    >
      {options.map((opt, idx) => {
        const selected = opt.id === value;
        const displayLabel = shortSkinLabel(opt);
        return (
          <div
            key={opt.id}
            className={'skin-swatch-wrap' + (selected ? ' is-selected' : '')}
          >
            <button
              ref={(el) => {
                btnRefs.current[idx] = el;
              }}
              type="button"
              role="radio"
              aria-checked={selected}
              aria-label={opt.label}
              title={opt.label}
              disabled={disabled}
              tabIndex={selected ? 0 : -1}
              className={'skin-swatch-card' + (selected ? ' is-selected' : '')}
              onClick={() => !disabled && onChange(opt.id)}
              onKeyDown={(e) => handleKeyDown(e, idx)}
            >
              <span
                className={`skin-swatch-preview ${previewClassForOption(opt.id)}`}
                aria-hidden="true"
              >
                {opt.id === 'animated' && (
                  <span className="skin-swatch-anim-tag">Rigged</span>
                )}
                {selected && <span className="skin-swatch-check" aria-hidden="true" />}
              </span>
              <span className="skin-swatch-label">{displayLabel}</span>
            </button>
          </div>
        );
      })}
    </div>
  );
}
