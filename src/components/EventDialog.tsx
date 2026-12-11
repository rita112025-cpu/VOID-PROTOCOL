import { useEffect, useRef, type KeyboardEvent } from 'react';
import type { EventKind, EventOption } from '../data/events';
import type { EventOptionRow } from './eventView';
import { eventTitle } from './eventView';

interface EventDialogProps {
  kind: EventKind;
  options: EventOptionRow[];
  onChoose: (option: EventOption) => void;
}

/**
 * The pending random event. It cannot be skipped: there is no close button,
 * Escape and clicks on the backdrop do nothing, and the game behind it is made
 * inert by the caller. Keys 1..3 pick an option (handled by the game screen).
 *
 * Focus starts on the dialog itself, not on an option: a player who presses
 * Space or Enter out of habit (to end the turn) must not pick an option by
 * accident. An option is chosen only by clicking it, by its number key, or by
 * tabbing to it and pressing Enter or Space. Tab and Shift+Tab cycle through
 * the options and never leave the dialog. After a choice focus goes back to
 * the page, so the next Space ends the turn instead of pressing a stale
 * button. A disabled option keeps its own name and shows the engine's reason
 * underneath it, so the reason never replaces the option's accessible name.
 */
export function EventDialog({ kind, options, onChoose }: EventDialogProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);

  useEffect(() => {
    dialogRef.current?.focus();
  }, [options]);

  const choose = (option: EventOption): void => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    onChoose(option);
  };

  const keepFocusInside = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== 'Tab') return;
    const buttons = optionRefs.current.filter((button): button is HTMLButtonElement => button !== null);
    if (buttons.length === 0) return;
    const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
    let next: number;
    if (event.shiftKey) next = current <= 0 ? buttons.length - 1 : current - 1;
    else next = current < 0 || current === buttons.length - 1 ? 0 : current + 1;
    event.preventDefault();
    buttons[next]!.focus();
  };

  return (
    <div className="fixed inset-0 z-20 flex items-center justify-center bg-black/75">
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="event-title"
        data-testid="event-dialog"
        onKeyDown={keepFocusInside}
        className="w-[28rem] rounded-lg border border-violet-500 bg-slate-950 p-6 shadow-[0_0_40px_rgba(139,92,246,0.2)] outline-none"
      >
        <h2 id="event-title" className="text-lg font-semibold text-violet-200">
          {eventTitle(kind)}
        </h2>
        <p className="mt-1 text-xs text-slate-400">必須選一個才能繼續。按 1～{options.length} 或點選。</p>
        <ul className="mt-4 grid gap-2">
          {options.map((option, index) => {
            const disabled = option.blockedReason !== null;
            return (
              <li key={option.option}>
                <button
                  ref={(button) => {
                    optionRefs.current[index] = button;
                  }}
                  type="button"
                  disabled={disabled}
                  aria-label={`${index + 1}. ${option.label}`}
                  title={option.blockedReason ?? undefined}
                  onClick={() => choose(option.option)}
                  className="w-full rounded border border-violet-700 px-4 py-3 text-left hover:bg-violet-950/60 focus:outline focus:outline-2 focus:outline-violet-300 disabled:cursor-not-allowed disabled:border-slate-800 disabled:hover:bg-transparent"
                  data-testid={`event-option-${option.option}`}
                >
                  <span className="font-mono text-violet-400">{index + 1}. </span>
                  <span className="font-semibold text-violet-100">{option.label}</span>
                  <span className="mt-1 block text-xs text-slate-400">{option.description}</span>
                  {disabled && (
                    <span className="mt-1 block text-xs text-amber-300">{option.blockedReason}</span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
