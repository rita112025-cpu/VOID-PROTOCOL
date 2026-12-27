import { useEffect, useRef, useState } from 'react';
import type { RunSetup, UnlockId } from '../data/runSetup';
import { difficultyOptions, perkOptions, type SetupOption } from './setupView';

interface SetupDialogProps {
  /** Null for a random seed. */
  seed: string | null;
  initial: Readonly<RunSetup>;
  unlocked: readonly UnlockId[];
  /** Why unlocked options may be missing, or null. */
  problem: string | null;
  /** What starting a new run would replace, or null. */
  warning: string | null;
  onStart: (setup: RunSetup) => void;
  onCancel: () => void;
}

interface OptionGroupProps<Id> {
  legend: string;
  name: string;
  options: readonly SetupOption<Id>[];
  chosen: Id;
  onChoose: (id: Id) => void;
}

function OptionGroup<Id extends string | null>({ legend, name, options, chosen, onChoose }: OptionGroupProps<Id>) {
  return (
    <fieldset className="mt-4">
      <legend className="text-xs tracking-widest text-slate-400">{legend}</legend>
      <div className="mt-1 space-y-1">
        {options.map((option) => (
          <label
            key={option.id ?? 'none'}
            className={`flex items-start gap-3 rounded border px-3 py-1.5 ${
              option.locked !== null
                ? 'cursor-not-allowed border-slate-800 text-slate-500'
                : option.id === chosen
                  ? 'cursor-pointer border-cyan-400 bg-cyan-950/60 text-cyan-100'
                  : 'cursor-pointer border-slate-700 text-slate-200 hover:border-cyan-600'
            }`}
          >
            <input
              type="radio"
              name={name}
              value={option.id ?? 'none'}
              checked={option.id === chosen}
              disabled={option.locked !== null}
              onChange={() => onChoose(option.id)}
              className="mt-1 accent-cyan-400"
            />
            <span className="min-w-0">
              <span className="text-sm font-semibold">{option.name}</span>
              <span className="block text-xs opacity-80">{option.effect}</span>
              {option.locked !== null && <span className="block text-xs text-amber-300/90">未解鎖：{option.locked}</span>}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/**
 * Difficulty and perk for a new run. Focus starts on the dialog itself, so a
 * held or repeated Enter from the seed field does not start the run unseen.
 * Escape cancels. The menu behind is inert, so Tab stays among these controls.
 */
export function SetupDialog({ seed, initial, unlocked, problem, warning, onStart, onCancel }: SetupDialogProps) {
  const [setup, setSetup] = useState<RunSetup>({ ...initial });
  const dialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    dialogRef.current?.focus();
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onCancel]);

  return (
    <div className="fixed inset-0 z-10 flex items-center justify-center bg-black/70 p-4">
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="setup-title"
        data-testid="setup-dialog"
        className="flex max-h-full w-[32rem] flex-col rounded-lg border border-cyan-700 bg-slate-950 p-6 outline-none"
      >
        <h2 id="setup-title" className="shrink-0 text-lg font-semibold text-cyan-200">
          開始新遊戲
        </h2>
        <p className="mt-1 shrink-0 text-xs break-all text-slate-400">Seed：{seed ?? '隨機'}</p>
        <div className="min-h-0 overflow-y-auto">
          {problem !== null && (
            <p className="mt-3 rounded border border-rose-700 bg-rose-950/50 px-2 py-1 text-xs text-rose-200" role="alert" data-testid="setup-problem">
              {problem}
            </p>
          )}
          <OptionGroup
            legend="難度"
            name="difficulty"
            options={difficultyOptions(unlocked)}
            chosen={setup.difficulty}
            onChoose={(difficulty) => setSetup((current) => ({ ...current, difficulty }))}
          />
          <OptionGroup
            legend="角色能力（最多一個）"
            name="perk"
            options={perkOptions(unlocked)}
            chosen={setup.perk}
            onChoose={(perk) => setSetup((current) => ({ ...current, perk }))}
          />
        </div>
        {warning !== null && (
          <p className="mt-4 shrink-0 rounded border border-amber-700 bg-amber-950/40 px-2 py-1 text-xs break-words text-amber-200" role="status" data-testid="setup-warning">
            {warning}
          </p>
        )}
        <div className="mt-4 flex shrink-0 justify-end gap-3">
          <button type="button" onClick={onCancel} className="rounded border border-slate-600 px-4 py-2 text-sm text-slate-300 hover:border-cyan-500 hover:text-cyan-200">
            取消
          </button>
          <button type="button" onClick={() => onStart(setup)} className="rounded bg-cyan-500 px-6 py-2 text-sm font-semibold text-slate-950 hover:bg-cyan-300">
            開始
          </button>
        </div>
      </div>
    </div>
  );
}
