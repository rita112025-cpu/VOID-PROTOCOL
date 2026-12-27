import { useCallback, useMemo, useState } from 'react';
import type { RunSetup } from '../data/runSetup';
import { MAX_RUNS } from '../systems/ProgressSchema';
import type { ClearResult, ProgressLoad } from '../systems/ProgressStore';
import type { LoadResult } from '../systems/SaveSystem';
import { ConfirmDialog } from './ConfirmDialog';
import { clearPrompt, describeClear, historyRows, progressProblem, progressStats, statRows } from './progressView';
import { newGamePrompt, type ConfirmPrompt } from './saveMessages';
import { setupLabel } from './setupView';

interface ProgressScreenProps {
  progress: ProgressLoad;
  /** The auto save a replay would replace, to warn about it first. */
  auto: LoadResult;
  startError: string | null;
  /** Plays the same run again: its seed with its own setup. */
  onReplay: (seed: string, setup: RunSetup) => void;
  onClear: () => ClearResult;
  onBack: () => void;
}

type Pending = { prompt: ConfirmPrompt } & ({ kind: 'clear' } | { kind: 'replay'; seed: string; setup: RunSetup });

/** Statistics and history of every recorded run, with a way to clear them. */
export function ProgressScreen({ progress, auto, startError, onReplay, onClear, onBack }: ProgressScreenProps) {
  const [pending, setPending] = useState<Pending | null>(null);
  const [cleared, setCleared] = useState<ClearResult | null>(null);
  const cancel = useCallback(() => setPending(null), []);
  const runs = useMemo(() => (progress.kind === 'ok' ? progress.runs : []), [progress]);
  const stats = useMemo(() => progressStats(runs), [runs]);
  const rows = useMemo(() => historyRows(runs), [runs]);
  const problem = progressProblem(progress);
  const clearing = clearPrompt(progress);

  const requestReplay = (seed: string, setup: RunSetup): void => {
    const prompt = newGamePrompt(auto);
    if (prompt) setPending({ kind: 'replay', seed, setup, prompt });
    else onReplay(seed, setup);
  };

  const confirm = (action: Pending): void => {
    setPending(null);
    if (action.kind === 'replay') onReplay(action.seed, action.setup);
    else setCleared(onClear());
  };

  return (
    <main className="flex h-screen items-center justify-center bg-[radial-gradient(ellipse_at_center,#0c1a24_0%,#05080d_70%)] p-4">
      <section
        inert={pending !== null}
        className="flex max-h-full w-[52rem] flex-col rounded-lg border border-cyan-900/60 bg-slate-950/80 p-6"
        data-testid="progress-screen"
      >
        <header className="flex shrink-0 items-center justify-between">
          <h1 className="text-2xl font-bold tracking-widest text-cyan-300">遊戲紀錄</h1>
          <button type="button" onClick={onBack} className="rounded border border-slate-600 px-4 py-2 text-sm text-slate-200 hover:border-cyan-500 hover:text-cyan-200">
            回主選單
          </button>
        </header>

        {startError !== null && (
          <p className="mt-3 shrink-0 text-sm text-rose-300" role="alert">
            {startError}
          </p>
        )}
        {cleared && (
          <p
            className={`mt-3 shrink-0 rounded border px-3 py-2 text-sm break-words ${
              cleared.ok ? 'border-teal-700 bg-teal-950/40 text-teal-200' : 'border-rose-700 bg-rose-950/50 text-rose-200'
            }`}
            role="status"
            data-testid="clear-message"
          >
            {describeClear(cleared)}
          </p>
        )}
        {problem !== null && (
          <p className="mt-3 shrink-0 rounded border border-rose-700 bg-rose-950/50 px-3 py-2 text-sm break-words text-rose-200" role="alert" data-testid="progress-problem">
            {problem}
          </p>
        )}
        {problem === null && stats === null && (
          <p className="mt-6 text-center text-slate-400" data-testid="progress-empty">
            還沒有紀錄
          </p>
        )}

        {stats && (
          <>
            <dl className="mt-4 grid shrink-0 grid-cols-3 gap-x-4 gap-y-3 text-sm" data-testid="progress-stats">
              {statRows(stats).map(([label, value]) => (
                <div key={label}>
                  <dt className="text-xs text-slate-500">{label}</dt>
                  <dd className="mt-0.5 text-slate-100">{value}</dd>
                </div>
              ))}
            </dl>
            <div className="mt-4 min-h-0 overflow-y-auto rounded border border-slate-800" tabIndex={0} role="region" aria-label="歷史" data-testid="progress-history">
              <table className="w-full table-fixed text-left text-sm">
                <thead className="sticky top-0 bg-slate-900 text-xs text-slate-400">
                  <tr>
                    <th className="w-36 px-3 py-2 font-normal">時間</th>
                    <th className="w-36 px-3 py-2 font-normal">結果</th>
                    <th className="w-36 px-3 py-2 font-normal">難度與能力</th>
                    <th className="w-16 px-3 py-2 font-normal">回合</th>
                    <th className="w-16 px-3 py-2 font-normal">等級</th>
                    <th className="px-3 py-2 font-normal">Seed</th>
                    <th className="w-20 px-3 py-2 font-normal">
                      <span className="sr-only">再玩</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.id} className="border-t border-slate-800 text-slate-300">
                      <td className="px-3 py-1.5 font-mono text-xs">{row.time}</td>
                      <td className={`px-3 py-1.5 ${row.won ? 'text-teal-300' : 'text-rose-300'}`}>{row.result}</td>
                      <td className="px-3 py-1.5">{setupLabel(row.setup)}</td>
                      <td className="px-3 py-1.5">{row.turns}</td>
                      <td className="px-3 py-1.5">Lv {row.level}</td>
                      <td className="px-3 py-1.5 font-mono text-xs break-all">{row.seed}</td>
                      <td className="px-3 py-1.5">
                        <button
                          type="button"
                          onClick={() => requestReplay(row.seed, row.setup)}
                          aria-label={`以 Seed ${row.seed} 再玩`}
                          className="rounded border border-slate-600 px-3 py-1 text-xs text-slate-200 hover:border-cyan-500 hover:text-cyan-200"
                        >
                          再玩
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}

        <footer className="mt-4 flex shrink-0 items-center justify-between gap-4">
          <p className="text-xs text-slate-500">紀錄只存在這台裝置的這個瀏覽器，最多保留 {MAX_RUNS} 局；清除瀏覽器資料就會消失。</p>
          {clearing && (
            <button
              type="button"
              onClick={() => setPending({ kind: 'clear', prompt: clearing })}
              className="shrink-0 rounded border border-rose-800 px-3 py-1.5 text-xs text-rose-300 hover:bg-rose-950/60"
            >
              清除紀錄
            </button>
          )}
        </footer>
      </section>

      {pending && (
        <ConfirmDialog
          title={pending.prompt.title}
          message={pending.prompt.message}
          confirmLabel={pending.kind === 'clear' ? '確認清除' : '開始新遊戲'}
          onCancel={cancel}
          onConfirm={() => confirm(pending)}
        />
      )}
    </main>
  );
}
