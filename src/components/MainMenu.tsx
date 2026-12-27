import { useCallback, useState, type FormEvent } from 'react';
import type { GameState } from '../core/GameState';
import { STANDARD_SETUP, type RunSetup } from '../data/runSetup';
import type { ProgressLoad } from '../systems/ProgressStore';
import type { LoadResult, RunInfo } from '../systems/SaveSystem';
import { ConfirmDialog } from './ConfirmDialog';
import { HelpButton } from './HelpButton';
import { HelpDialog } from './HelpDialog';
import { MuteButton, type SoundSwitch } from './MuteButton';
import { progressProblem } from './progressView';
import { resumable } from './resume';
import { describeLoadProblem, manualLoadPrompt, migrationNotice, newGamePrompt, type ConfirmPrompt, type LoadProblem } from './saveMessages';
import { SetupDialog } from './SetupDialog';
import { unlockedOf, unlocksProblem } from './setupView';
import { opensHelpFirst, type TutorialSwitch } from './tutorialSwitch';

export interface MenuSaves {
  auto: LoadResult;
  manual: LoadResult;
}

interface MainMenuProps {
  saves: MenuSaves;
  progress: ProgressLoad;
  startError: string | null;
  /** Chosen first when a new run is set up; the standard setup without it. */
  initialSetup?: Readonly<RunSetup>;
  /** Null asks for a random seed. */
  onStart: (seed: string | null, setup: RunSetup) => void;
  /** `run` comes from the same save as `state`; undefined when that save has none. */
  onContinue: (state: GameState, run: RunInfo | undefined) => void;
  onOpenProgress: () => void;
  /** The button is left out without it. */
  sound?: SoundSwitch;
  /** The help is left out without it. */
  tutorial?: TutorialSwitch;
}

function runOf(result: LoadResult): RunInfo | undefined {
  return result.kind === 'ok' ? result.run : undefined;
}

function SaveProblem({ problem }: { problem: LoadProblem }) {
  return (
    <li>
      <p className="font-semibold">{problem.title}</p>
      <p className="mt-1">{problem.body}</p>
      <details className="mt-2 text-xs text-rose-300/80">
        <summary className="cursor-pointer select-none">技術詳細資訊</summary>
        <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-2 font-mono break-all">
          <dt>代碼</dt>
          <dd>{problem.details.code}</dd>
          <dt>摘要</dt>
          <dd>{problem.details.detail}</dd>
        </dl>
      </details>
    </li>
  );
}

export function MainMenu({ saves, progress, startError, initialSetup = STANDARD_SETUP, onStart, onContinue, onOpenProgress, sound, tutorial }: MainMenuProps) {
  const [seed, setSeed] = useState('');
  const autoState = resumable(saves.auto);
  const manualState = resumable(saves.manual);
  const notices = (
    [
      ['自動存檔', saves.auto],
      ['手動存檔', saves.manual],
    ] as const
  ).flatMap(([label, result]) => {
    const notice = migrationNotice(result);
    return notice === null ? [] : [`${label}：${notice}`];
  });
  const [pendingManualLoad, setPendingManualLoad] = useState<ConfirmPrompt | null>(null);
  const [settingUp, setSettingUp] = useState(false);
  /** The first new game shows the help before the setup; the button shows only the help. */
  const [help, setHelp] = useState<'button' | 'before-setup' | null>(null);
  const problems = [describeLoadProblem('自動存檔', saves.auto), describeLoadProblem('手動存檔', saves.manual)].filter(
    (p): p is LoadProblem => p !== null,
  );

  const requestManualLoad = (state: GameState): void => {
    const prompt = manualLoadPrompt(saves.auto);
    if (prompt) setPendingManualLoad(prompt);
    else onContinue(state, runOf(saves.manual));
  };
  const cancelManualLoad = useCallback(() => setPendingManualLoad(null), []);

  const cancelSetup = useCallback(() => setSettingUp(false), []);
  const chosenSeed = seed.trim() || null;

  const handleSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (opensHelpFirst(tutorial)) setHelp('before-setup');
    else setSettingUp(true);
  };
  const onHelpSeen = tutorial?.onHelpSeen;
  const closeHelp = useCallback(() => {
    if (help === 'before-setup') setSettingUp(true);
    setHelp(null);
    onHelpSeen?.();
  }, [help, onHelpSeen]);

  return (
    <main className="flex min-h-screen items-center justify-center bg-[radial-gradient(ellipse_at_center,#0c1a24_0%,#05080d_70%)]">
      {/* inert keeps the menu behind an open dialog out of reach of Tab, clicks and Enter. */}
      <section inert={pendingManualLoad !== null || settingUp || help !== null} className="w-[28rem] rounded-lg border border-cyan-900/60 bg-slate-950/80 p-8 shadow-[0_0_40px_rgba(34,211,238,0.08)]">
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs tracking-[0.4em] text-cyan-500/70">EMERGENCY PROTOCOL ACTIVE</p>
          {sound && <MuteButton {...sound} />}
        </div>
        <h1 className="mt-2 text-4xl font-bold tracking-widest text-cyan-300">VOID PROTOCOL</h1>
        <p className="mt-1 text-lg text-slate-400">虛空協議</p>
        <p className="mt-6 text-sm leading-relaxed text-slate-400">
          太空站失控，氧氣正在流失。探索艙室、擊敗守衛，抵達逃生核心。
        </p>

        {problems.length > 0 && (
          <ul className="mt-6 space-y-3 rounded border border-rose-700 bg-rose-950/50 p-3 text-sm text-rose-200" role="alert">
            {problems.map((problem) => (
              <SaveProblem key={problem.title} problem={problem} />
            ))}
          </ul>
        )}

        {progress.kind === 'corrupt' && (
          <p className="mt-6 rounded border border-amber-700 bg-amber-950/40 p-2 text-xs text-amber-200" role="status" data-testid="menu-progress-problem">
            {progressProblem(progress)}
          </p>
        )}

        {(autoState || manualState) && (
          <div className="mt-6 grid gap-2">
            {notices.map((notice) => (
              <p key={notice} className="rounded border border-amber-700 bg-amber-950/40 p-2 text-xs text-amber-200" role="status" data-testid="migration-notice">
                {notice}
              </p>
            ))}
            {autoState && (
              <button
                type="button"
                onClick={() => onContinue(autoState, runOf(saves.auto))}
                className="rounded border border-cyan-500 py-2 font-semibold tracking-widest text-cyan-200 hover:bg-cyan-950"
              >
                繼續遊戲（第 {autoState.turn} 回合）
              </button>
            )}
            {manualState && (
              <button
                type="button"
                onClick={() => requestManualLoad(manualState)}
                className="rounded border border-slate-600 py-2 tracking-widest text-slate-300 hover:border-cyan-500 hover:text-cyan-200"
              >
                讀取手動存檔（第 {manualState.turn} 回合）
              </button>
            )}
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-8 space-y-4">
          <label className="block text-sm text-slate-400" htmlFor="seed-input">
            Random Seed（留空則隨機）
          </label>
          <input
            id="seed-input"
            value={seed}
            onChange={(event) => setSeed(event.target.value)}
            maxLength={32}
            placeholder="例如 ALPHA-7"
            className="w-full rounded border border-cyan-900 bg-slate-900 px-3 py-2 font-mono text-cyan-200 outline-none focus:border-cyan-400"
          />
          <button
            type="submit"
            className="w-full rounded bg-cyan-500 py-3 font-semibold tracking-widest text-slate-950 transition hover:bg-cyan-300 focus-visible:outline-2 focus-visible:outline-cyan-200"
          >
            新遊戲
          </button>
          {startError && (
            <p className="text-sm text-rose-300" role="alert">
              {startError}
            </p>
          )}
        </form>
        <div className="mt-3 flex gap-2">
          {tutorial && (
            <HelpButton
              open={help === 'button'}
              onOpen={() => setHelp('button')}
              className="flex-1 rounded border border-slate-600 py-2 tracking-widest text-slate-300 hover:border-cyan-500 hover:text-cyan-200"
            />
          )}
          <button
            type="button"
            onClick={onOpenProgress}
            className="flex-1 rounded border border-slate-600 py-2 tracking-widest text-slate-300 hover:border-cyan-500 hover:text-cyan-200"
          >
            紀錄
          </button>
        </div>
      </section>

      {tutorial && help !== null && <HelpDialog hintsOn={tutorial.hintsOn} onHintsChange={tutorial.onHintsChange} onClose={closeHelp} />}

      {pendingManualLoad && manualState && (
        <ConfirmDialog
          title={pendingManualLoad.title}
          message={pendingManualLoad.message}
          confirmLabel="確認讀取"
          onCancel={cancelManualLoad}
          onConfirm={() => {
            setPendingManualLoad(null);
            onContinue(manualState, runOf(saves.manual));
          }}
        />
      )}
      {settingUp && (
        <SetupDialog
          seed={chosenSeed}
          initial={initialSetup}
          unlocked={unlockedOf(progress)}
          problem={unlocksProblem(progress)}
          warning={newGamePrompt(saves.auto)?.message ?? null}
          onCancel={cancelSetup}
          onStart={(setup) => {
            setSettingUp(false);
            onStart(chosenSeed, setup);
          }}
        />
      )}
    </main>
  );
}
