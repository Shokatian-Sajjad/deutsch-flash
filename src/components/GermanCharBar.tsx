import React from 'react';

const GERMAN_CHARS = ['ä', 'ö', 'ü', 'ß', 'Ä', 'Ö', 'Ü'] as const;

interface GermanCharBarProps {
  inputRef?: React.RefObject<HTMLInputElement | HTMLTextAreaElement | null>;
  onInsert?: (char: string) => void;
  compact?: boolean;
  className?: string;
}

/**
 * Quick-insert toolbar for German umlauts and Eszett (NFR 5.4).
 * Uses onMouseDown preventDefault so clicking a character button never blurs
 * the focused text input on macOS, Windows, or iOS.
 */
export const GermanCharBar: React.FC<GermanCharBarProps> = ({
  inputRef,
  onInsert,
  compact = false,
  className = '',
}) => {
  const handleInsert = (char: string) => {
    const el =
      inputRef?.current ??
      (document.activeElement instanceof HTMLInputElement ||
      document.activeElement instanceof HTMLTextAreaElement
        ? document.activeElement
        : null);

    if (el) {
      const start = el.selectionStart ?? el.value.length;
      const end = el.selectionEnd ?? el.value.length;
      const nextValue =
        el.value.slice(0, start) + char + el.value.slice(end);

      // Dispatch React-compatible native input value setter
      const proto =
        el instanceof HTMLTextAreaElement
          ? window.HTMLTextAreaElement.prototype
          : window.HTMLInputElement.prototype;
      const nativeSetter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
      if (nativeSetter) {
        nativeSetter.call(el, nextValue);
        el.dispatchEvent(new Event('input', { bubbles: true }));
      } else if (onInsert) {
        onInsert(char);
      }

      requestAnimationFrame(() => {
        el.focus();
        el.setSelectionRange(start + char.length, start + char.length);
      });
      return;
    }

    if (onInsert) {
      onInsert(char);
    }
  };

  return (
    <div
      className={`inline-flex flex-wrap items-center gap-1.5 ${className}`}
      role="toolbar"
      aria-label="German special characters"
    >
      <span className="text-[11px] font-medium uppercase tracking-wider text-[var(--text-muted)] mr-1 select-none">
        DE
      </span>
      {GERMAN_CHARS.map((ch) => (
        <button
          key={ch}
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => handleInsert(ch)}
          className={`${
            compact ? 'px-2 py-0.5 text-xs' : 'px-2.5 py-1 text-sm'
          } font-semibold rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-primary)] hover:border-[#FFB300] hover:bg-[#FFB300]/15 active:scale-95 transition cursor-pointer select-none`}
          title={`Insert ${ch}`}
        >
          {ch}
        </button>
      ))}
    </div>
  );
};
