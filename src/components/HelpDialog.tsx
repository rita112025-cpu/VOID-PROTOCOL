import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { HELP_PAGES, type LegendEntry } from './helpContent';

interface HelpDialogProps {
  hintsOn: boolean;
  onHintsChange: (on: boolean) => void;
  /** Read to the end, skipped or Escape. */
  onClose: () => void;
  initialPage?: number;
}

const SECONDARY =
  'rounded border border-slate-600 px-4 py-2 text-sm text-slate-200 hover:border-cyan-500 hover:text-cyan-200 disabled:cursor-not-allowed disabled:border-slate-800 disabled:text-slate-600';

/** The mark as the map draws it, next to its name: never colour alone. */
function Mark({ entry }: { entry: LegendEntry }): ReactNode {
  if (entry.shape === 'letter') {
    return (
      <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-xs font-bold text-slate-950" style={{ backgroundColor: entry.colour }}>
        {entry.letter}
      </span>
    );
  }
  if (entry.shape === 'exit') {
    return (
      <span className="flex h-5 w-5 shrink-0 items-center justify-center border-2 text-sm leading-none" style={{ borderColor: entry.colour, color: entry.colour }} aria-hidden="true">
        +
      </span>
    );
  }
  return (
    <span
      className={entry.shape === 'dot' ? 'mx-1 h-3 w-3 shrink-0 rounded-full' : 'h-5 w-5 shrink-0 border border-slate-500'}
      style={{ backgroundColor: entry.colour }}
      aria-hidden="true"
    />
  );
}

/**
 * How to play, three short pages. Focus starts on the dialog itself, so a
 * player still pressing Space does not turn a page by accident. Escape closes;
 * Tab stays inside. The caller makes what is behind it inert, keeps the game
 * keys away from the game, and gives the focus back.
 */
export function HelpDialog({ hintsOn, onHintsChange, onClose, initialPage = 0 }: HelpDialogProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const [index, setIndex] = useState(initialPage);
  const page = HELP_PAGES[index]!;
  const isLast = index === HELP_PAGES.length - 1;

  // Also after a page turn that disabled the focused button: the focus must never fall out of the dialog.
  useEffect(() => {
    const dialog = dialogRef.current;
    const focused = document.activeElement;
    if (dialog && (focused === dialog || !dialog.contains(focused) || focused?.matches(':disabled'))) dialog.focus();
  }, [index]);

  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent): void => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const keepFocusInside = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== 'Tab') return;
    const controls = [...event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled), input')];
    const current = controls.findIndex((control) => control === document.activeElement);
    const last = controls.length - 1;
    const next = event.shiftKey ? (current <= 0 ? last : current - 1) : current === last ? 0 : current + 1;
    event.preventDefault();
    controls[next]?.focus();
  };

  return (
    <div className="fixed inset-0 z-20 flex items-center justify-center bg-black/75">
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="help-title"
        data-testid="help-dialog"
        onKeyDown={keepFocusInside}
        className="max-h-[calc(100vh-2rem)] w-[30rem] max-w-[calc(100vw-2rem)] overflow-y-auto rounded-lg border border-cyan-700 bg-slate-950 p-6 text-slate-200 outline-none"
      >
        <p className="text-xs tracking-widest text-slate-500">
          怎麼玩 · 第 {index + 1} 頁，共 {HELP_PAGES.length} 頁
        </p>
        <div className="min-h-72" aria-live="polite">
          <h2 id="help-title" className="mt-1 text-xl font-bold text-cyan-200">
            {page.title}
          </h2>
          {page.steps.length > 0 && (
            <ol className="mt-4 list-decimal space-y-2 pl-6">
              {page.steps.map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ol>
          )}
          {page.notes.length > 0 && (
            <ul className="mt-4 space-y-1 text-sm text-slate-400">
              {page.notes.map((note) => (
                <li key={note}>{note}</li>
              ))}
            </ul>
          )}
          {page.legend && (
            <ul className="mt-4 grid grid-flow-col grid-rows-7 gap-x-4 gap-y-2 text-sm" data-testid="legend">
              {page.legend.map((entry) => (
                <li key={entry.label} className="flex items-center gap-2">
                  <Mark entry={entry} />
                  <span>{entry.label}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
        <label className="mt-4 flex items-center gap-2 text-sm text-slate-300">
          <input type="checkbox" checked={hintsOn} onChange={(event) => onHintsChange(event.target.checked)} className="accent-cyan-500" />
          遊戲中顯示「下一步」提示
        </label>
        <div className="mt-4 flex items-center gap-2">
          <button type="button" className={SECONDARY} disabled={index === 0} onClick={() => setIndex(index - 1)}>
            上一頁
          </button>
          {!isLast && (
            <button type="button" className={SECONDARY} onClick={onClose}>
              跳過
            </button>
          )}
          <button
            type="button"
            onClick={() => (isLast ? onClose() : setIndex(index + 1))}
            className="ml-auto rounded bg-cyan-600 px-6 py-2 text-sm font-semibold text-slate-950 hover:bg-cyan-400"
          >
            {isLast ? '知道了' : '下一頁'}
          </button>
        </div>
      </div>
    </div>
  );
}
