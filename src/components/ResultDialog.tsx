import { useEffect, useRef, type KeyboardEvent } from 'react';
import type { UnlockId } from '../data/runSetup';
import type { ResultView } from './resultView';
import { unlockName } from './setupView';

interface ResultDialogProps {
  view: ResultView;
  newBest: boolean;
  /** What this run unlocked. */
  unlocked?: readonly UnlockId[] | undefined;
  /** Something to know about how the run was recorded, or null. */
  notice: string | null;
  onRestart: () => void;
  onNewGame?: (() => void) | undefined;
  /** Leaves the run for the history; the button is left out without it. */
  onHistory?: (() => void) | undefined;
  onClose: () => void;
  onExit: () => void;
}

const SECONDARY = 'rounded border border-slate-600 py-2 text-sm text-slate-200 hover:border-cyan-500 hover:text-cyan-200';

/**
 * The end of a run, won or lost. Focus starts on the dialog itself, not on a
 * button: a player still pressing Space or Enter to end turns must not restart
 * the run by accident. Clicking the backdrop does nothing for the same reason.
 * Escape closes the dialog to look at the map; Tab stays inside.
 */
export function ResultDialog({ view, newBest, unlocked = [], notice, onRestart, onNewGame, onHistory, onClose, onExit }: ResultDialogProps) {
  const dialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    dialogRef.current?.focus();
  }, []);

  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent): void => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const keepFocusInside = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== 'Tab') return;
    const buttons = [...event.currentTarget.querySelectorAll('button')];
    const current = buttons.findIndex((button) => button === document.activeElement);
    const last = buttons.length - 1;
    const next = event.shiftKey ? (current <= 0 ? last : current - 1) : current === last ? 0 : current + 1;
    event.preventDefault();
    buttons[next]?.focus();
  };

  return (
    <div className="fixed inset-0 z-20 flex items-center justify-center bg-black/75">
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="result-title"
        data-testid="result-dialog"
        onKeyDown={keepFocusInside}
        className={`w-[28rem] rounded-lg border bg-slate-950 p-6 outline-none ${view.won ? 'border-teal-500' : 'border-rose-600'}`}
      >
        <div className="flex items-center justify-between gap-3">
          <h2 id="result-title" className={`text-xl font-bold ${view.won ? 'text-teal-200' : 'text-rose-200'}`}>
            {view.title}
          </h2>
          {newBest && (
            <span className="shrink-0 rounded bg-amber-400 px-2 py-0.5 text-sm font-bold text-slate-950" data-testid="new-best">
              新紀錄
            </span>
          )}
        </div>
        <dl className="mt-4 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
          {view.rows.map(([label, value]) => (
            <div key={label} className="contents">
              <dt className="text-slate-500">{label}</dt>
              <dd className="min-w-0 break-words text-slate-200">{value}</dd>
            </div>
          ))}
        </dl>
        {unlocked.length > 0 && (
          <p className="mt-4 rounded border border-teal-600 bg-teal-950/50 px-2 py-1 text-sm text-teal-200" role="status" data-testid="new-unlocks">
            新解鎖：{unlocked.map(unlockName).join('、')}（回主選單開新遊戲時可選）
          </p>
        )}
        {notice !== null && (
          <p className="mt-4 rounded border border-amber-700 bg-amber-950/40 px-2 py-1 text-xs break-words text-amber-200" role="status" data-testid="record-notice">
            {notice}
          </p>
        )}
        <div className="mt-5 grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={onRestart}
            className={`col-span-2 rounded py-2 text-sm font-semibold text-slate-950 ${view.won ? 'bg-teal-500 hover:bg-teal-400' : 'bg-rose-500 hover:bg-rose-400'}`}
          >
            以相同 Seed 再玩
          </button>
          {onNewGame && (
            <button type="button" onClick={onNewGame} className={`col-span-2 ${SECONDARY}`}>
              開新局（隨機 Seed）
            </button>
          )}
          {onHistory && (
            <button type="button" onClick={onHistory} className={`col-span-2 ${SECONDARY}`}>
              看歷史
            </button>
          )}
          <button type="button" onClick={onClose} className={SECONDARY}>
            看地圖
          </button>
          <button type="button" onClick={onExit} className={SECONDARY}>
            回主選單
          </button>
        </div>
      </div>
    </div>
  );
}
