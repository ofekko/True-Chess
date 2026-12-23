import { useRef, type KeyboardEvent } from 'react';
import { isSculptedFinishId } from './skins/skinRegistry';

export interface SkinSwatchOption {
  id: string;
  label: string;
}

function shortSkinLabel(option: SkinSwatchOption): string {
  return option.label.replace(/^Sculpted:\s*/i, '');
}

function sculptedThumbUrl(id: string): string {
  const base = import.meta.env.BASE_URL || './';
  const normalizedBase = base.endsWith('/') ? base : base + '/';
  return `${normalizedBase}assets/skins/${id}/albedo.webp`;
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

  return (
    <div
      id={id}
      role="radiogroup"
      aria-label={label}
      className={compact ? 'skin-swatch-row' : 'skin-swatch-grid'}
    >
      {options.map((opt, idx) => {
        const selected = opt.id === value;
        const isSculpted = isSculptedFinishId(opt.id);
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
                className={
                  'skin-swatch-preview' +
                  (opt.id === 'classic'
                    ? ' is-classic-board'
                    : opt.id === 'marble'
                      ? ' is-marble-piece'
                      : opt.id === 'animated'
                        ? ' is-animated-piece'
                        : ' is-sculpted')
                }
                aria-hidden="true"
              >
                {isSculpted ? (
                  <img
                    src={sculptedThumbUrl(opt.id)}
                    alt=""
                    loading="lazy"
                    decoding="async"
                    className="skin-swatch-img"
                  />
                ) : opt.id === 'animated' ? (
                  <span className="skin-swatch-anim-tag">Rigged</span>
                ) : null}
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
