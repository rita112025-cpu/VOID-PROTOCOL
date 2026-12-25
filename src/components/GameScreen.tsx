import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { enemyAt, nearestTarget } from '../combat/targeting';
import { applyAction, type GameAction } from '../core/GameEngine';
import type { GameState } from '../core/GameState';
import type { Position } from '../core/geometry';
import { GameCanvas } from '../rendering/GameCanvas';
import { autosaveOnChange } from '../systems/Autosave';
import type { ProgressStore } from '../systems/ProgressStore';
import { savesForRun, type RunInfo, type SaveResult, type SaveSystem } from '../systems/SaveSystem';
import { CombatPanel } from './CombatPanel';
import { EquipmentPanel, InventoryPanel } from './InventoryPanel';
import { dialogOptionIndex, pendingDialog } from './dialogKeys';
import { EventDialog } from './EventDialog';
import { eventOptions } from './eventView';
import { keyToIntent, type KeyTarget } from './input';
import { LevelUpDialog } from './LevelUpDialog';
import { canSaveManually, saveManually } from './manualSave';
import { EVENT_OPTIONS } from '../data/events';
import { defeatTitle, winSummary } from './playerView';
import { describeRecordFailure, recordFinishedRun } from './runResult';
import { SkillPanel } from './SkillPanel';
import { offerOptions } from './skillView';
import { groupLog } from './logView';
import { backupNotice } from './saveMessages';
import { StatusPanel } from './StatusPanel';

function describeSaveFailure(result: Exclude<SaveResult, { ok: true }>): string {
  if (result.error === 'backup-failed') {
    return `舊存檔損壞且無法備份（${result.detail}），為保護資料已停止寫入。`;
  }
  return `存檔失敗（${result.detail}）。`;
}

/** Typing in a field and pressing a focused button each need different handling of Space and Enter. */
function classifyTarget(target: EventTarget | null): KeyTarget {
  if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) {
    return 'text';
  }
  if (target instanceof Element && target.closest('button, a, summary')) return 'button';
  return 'other';
}

interface GameScreenProps {
  initialState: GameState;
  saveSystem: SaveSystem;
  /** Written into every save of this run, and the id its result is recorded under. */
  run?: RunInfo | undefined;
  progressStore?: ProgressStore;
  onExit: () => void;
  /** Start a fresh run with this seed (used after the player is down). */
  onRestart: (seed: string) => void;
}

export function GameScreen({ initialState, saveSystem, run, progressStore, onExit, onRestart }: GameScreenProps) {
  const [state, dispatch] = useReducer(applyAction, initialState);
  const runSaves = useMemo(() => savesForRun(saveSystem, run), [saveSystem, run]);
  const [autosaveEnabled, setAutosaveEnabled] = useState(true);
  const [saveMessage, setSaveMessage] = useState<{ text: string; isError: boolean } | null>(null);
  const [hint, setHint] = useState<string | null>(null);
  /** Last state known to match the auto slot (or the loaded state); autosave only fires on a real change from it. */
  const autosaveBaseline = useRef(initialState);
  /** Always the latest state, for key handlers that must not be re-registered on every change. */
  const stateRef = useRef(state);
  stateRef.current = state;

  useEffect(() => {
    if (!autosaveEnabled) return;
    const outcome = autosaveOnChange(runSaves, autosaveBaseline.current, state);
    if (!outcome.written) return;
    const { result } = outcome;
    if (!result.ok) {
      setAutosaveEnabled(false);
      setSaveMessage({ text: `自動存檔已停用：${describeSaveFailure(result)}`, isError: true });
      return;
    }
    autosaveBaseline.current = state;
    if (result.backupKey && result.backupReason) {
      setSaveMessage({ text: backupNotice('自動存檔', result.backupKey, result.backupReason), isError: false });
    }
  }, [state, autosaveEnabled, runSaves]);

  // Safe to run more than once for the same end: the store keeps one record per run id.
  useEffect(() => {
    if (progressStore === undefined) return;
    const result = recordFinishedRun(progressStore, state, run, Date.now());
    if (result === null || result.ok) return;
    const text = describeRecordFailure(result);
    setSaveMessage((shown) => ({ text: shown?.isError ? `${shown.text}${text}` : text, isError: true }));
  }, [state, run, progressStore]);

  const act = useCallback((action: GameAction): void => {
    setHint(null);
    dispatch(action);
  }, []);

  const attackNearest = useCallback((): void => {
    const target = nearestTarget(stateRef.current);
    if (target === null) setHint('射程內沒有敵人。');
    else act({ type: 'attack', targetId: target });
  }, [act]);

  const handleManualSave = (): void => {
    const result = saveManually(runSaves, state);
    if (result === null) return;
    if (!result.ok) {
      setSaveMessage({ text: describeSaveFailure(result), isError: true });
      return;
    }
    const backupNote =
      result.backupKey && result.backupReason ? backupNotice('手動存檔', result.backupKey, result.backupReason) : '';
    setSaveMessage({ text: `已手動存檔（第 ${state.turn} 回合）。${backupNote}`, isError: false });
  };

  const handleKey = useCallback(
    (event: KeyboardEvent): void => {
      const info = {
        key: event.key,
        repeat: event.repeat,
        ctrlKey: event.ctrlKey,
        metaKey: event.metaKey,
        altKey: event.altKey,
        target: classifyTarget(event.target),
      };
      // A pending dialog takes over the keyboard: the event first, then a skill choice. Only 1..n
      // choose; every other key does nothing and is not logged (Space or Enter on a focused
      // option still presses it, as a button normally does).
      const dialog = pendingDialog(stateRef.current);
      if (dialog !== null) {
        const index = dialogOptionIndex(stateRef.current, info);
        if (index === null) return;
        event.preventDefault();
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
        if (dialog === 'event') act({ type: 'chooseEvent', option: EVENT_OPTIONS[index]! });
        else act({ type: 'chooseSkill', skill: stateRef.current.player.skillOffer![index]! });
        return;
      }
      const intent = keyToIntent(info);
      if (!intent) return;
      event.preventDefault();
      if (intent.type === 'attackNearest') attackNearest();
      else if (intent.type === 'move') act({ type: 'move', direction: intent.direction });
      else act({ type: 'endTurn' });
    },
    [act, attackNearest],
  );

  useEffect(() => {
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [handleKey]);

  const handleTileClick = (tile: Position): void => {
    if (state.player.skillOffer !== null || state.pendingEvent !== null) return;
    const enemy = enemyAt(state, tile);
    if (enemy) act({ type: 'attack', targetId: enemy.id });
  };

  const recentLog = groupLog(state.log).slice(-8).reverse();
  const lost = state.status === 'lost';
  const won = state.status === 'won';
  const offer = useMemo(() => (state.player.skillOffer === null ? null : offerOptions(state)), [state]);
  const eventRows = useMemo(() => eventOptions(state), [state]);
  const win = useMemo(() => winSummary(state), [state]);
  const gameOverRef = useRef<HTMLElement>(null);
  const winRef = useRef<HTMLElement>(null);
  const logRef = useRef<HTMLElement>(null);
  // The newest line is at the top: a log scrolled down earlier must not hide it.
  useEffect(() => {
    logRef.current?.scrollTo({ top: 0 });
  }, [state.log]);
  // Bring the Game Over card into view when the run ends. Focus is left alone on purpose: a player still
  // pressing Space to end turns must not restart the run by accident.
  useEffect(() => {
    if (lost) gameOverRef.current?.scrollIntoView({ block: 'nearest' });
  }, [lost]);
  // Same for the victory card: scroll it into view, but do not move focus.
  useEffect(() => {
    if (won) winRef.current?.scrollIntoView({ block: 'nearest' });
  }, [won]);

  return (
    <>
    {state.pendingEvent !== null && (
      <EventDialog kind={state.pendingEvent.kind} options={eventRows} onChoose={(option) => act({ type: 'chooseEvent', option })} />
    )}
    {offer && <LevelUpDialog level={state.player.stats.level} options={offer} onChoose={(skill) => act({ type: 'chooseSkill', skill })} />}
    <div className="flex h-screen flex-col" inert={offer !== null || state.pendingEvent !== null}>
      <header className="flex items-center justify-between border-b border-cyan-900/60 px-4 py-2">
        <h1 className="font-bold tracking-[0.3em] text-cyan-300">VOID PROTOCOL</h1>
        <div className="flex gap-6 font-mono text-sm text-slate-400">
          <span data-testid="floor">FLOOR {state.floor}/{state.maxFloors}</span>
          <span data-testid="turn">TURN {state.turn}</span>
          <span>SEED {state.seed}</span>
        </div>
        <button
          type="button"
          onClick={onExit}
          className="rounded border border-slate-700 px-3 py-1 text-sm text-slate-300 hover:border-cyan-500 hover:text-cyan-200"
        >
          主選單
        </button>
      </header>

      <div className="flex min-h-0 flex-1 gap-4 p-4">
        <div className="flex min-w-0 flex-1 flex-col items-center gap-2">
          <GameCanvas state={state} onTileClick={handleTileClick} />
          <p className="text-xs text-slate-500">
            方向鍵 / WASD 移動 · 空白鍵 / Enter 結束回合 · F 攻擊最近的敵人（也可點擊射程內的敵人）· 升級或事件出現時按 1～3 選擇 · 紅框出口需擊敗本層 Boss 後開啟
          </p>
        </div>

        {/* Everything needed to decide a turn is pinned; only the gear block in the middle gives way and scrolls. */}
        <aside className="flex min-h-0 w-[22rem] shrink-0 flex-col gap-2 overflow-y-auto">
          {/* The victory card comes first in the side panel, so its buttons are in view without scrolling. */}
          {won && (
            <section ref={winRef} className="shrink-0 rounded border border-teal-500 bg-teal-950/60 px-3 py-2" role="status" aria-label="勝利" data-testid="win-card">
              <h2 className="font-bold text-teal-200">成功脫離太空站</h2>
              <p className="mt-1 text-sm text-teal-100/80">
                第 {win.turn} 回合 · Seed {win.seed} · Lv {win.level}
              </p>
              <div className="mt-2 grid grid-cols-[3fr_2fr] gap-2">
                <button
                  type="button"
                  onClick={() => onRestart(state.seed)}
                  className="rounded bg-teal-500 py-2 text-sm font-semibold text-slate-950 hover:bg-teal-400"
                >
                  以相同 Seed 重新開始
                </button>
                <button
                  type="button"
                  onClick={onExit}
                  className="rounded border border-teal-400/60 py-2 text-sm text-teal-100 hover:bg-teal-900/50"
                >
                  回主選單
                </button>
              </div>
            </section>
          )}
          {/* The Game Over card comes first in the side panel, so its buttons are in view without scrolling. */}
          {lost && (
            <section ref={gameOverRef} className="shrink-0 rounded border border-rose-600 bg-rose-950/60 px-3 py-2" role="alert" aria-label="遊戲結束" data-testid="game-over">
              <h2 className="font-bold text-rose-200" data-testid="game-over-title">{defeatTitle(state.lostReason)}</h2>
              <p className="mt-1 text-sm text-rose-100/80">
                撐到第 {state.turn} 回合 · Seed {state.seed}
              </p>
              <div className="mt-2 grid grid-cols-[3fr_2fr] gap-2">
                <button
                  type="button"
                  onClick={() => onRestart(state.seed)}
                  className="rounded bg-rose-500 py-2 text-sm font-semibold text-slate-950 hover:bg-rose-400"
                >
                  以相同 Seed 重新開始
                </button>
                <button
                  type="button"
                  onClick={onExit}
                  className="rounded border border-rose-400/60 py-2 text-sm text-rose-100 hover:bg-rose-900/50"
                >
                  回主選單
                </button>
              </div>
            </section>
          )}
          <StatusPanel state={state} />
          <CombatPanel state={state} onAttack={(targetId) => act({ type: 'attack', targetId })} />
          <div className="min-h-12 flex-1 space-y-2 overflow-y-auto" data-testid="gear">
            <EquipmentPanel state={state} onAction={act} />
            <InventoryPanel state={state} onAction={act} />
            <SkillPanel state={state} onAction={act} />
          </div>

          {hint && (
            <p role="status" className="shrink-0 rounded border border-amber-700 bg-amber-950/40 px-2 py-1 text-xs text-amber-200" data-testid="hint">
              {hint}
            </p>
          )}

          {saveMessage && (
            <p
              role={saveMessage.isError ? 'alert' : 'status'}
              data-testid="save-message"
              className={`max-h-14 shrink-0 overflow-y-auto rounded border px-2 py-1 text-xs break-words ${
                saveMessage.isError ? 'border-rose-700 bg-rose-950/50 text-rose-200' : 'border-cyan-900 text-cyan-200'
              }`}
            >
              {saveMessage.text}
            </p>
          )}

          <div className="grid shrink-0 grid-cols-[2fr_1fr] gap-2">
            <button
              type="button"
              onClick={(event) => {
                event.currentTarget.blur();
                act({ type: 'endTurn' });
              }}
              disabled={state.status !== 'playing' || state.player.skillOffer !== null || state.pendingEvent !== null}
              className="rounded bg-cyan-600 py-2 font-semibold tracking-widest text-slate-950 hover:bg-cyan-400 disabled:cursor-not-allowed disabled:bg-slate-700 disabled:text-slate-400"
            >
              結束回合
            </button>
            <button
              type="button"
              onClick={(event) => {
                event.currentTarget.blur();
                handleManualSave();
              }}
              disabled={!canSaveManually(state)}
              className="rounded border border-slate-600 py-2 text-sm text-slate-300 hover:border-cyan-500 hover:text-cyan-200 disabled:cursor-not-allowed disabled:border-slate-800 disabled:text-slate-600"
            >
              手動存檔
            </button>
          </div>

          <section ref={logRef} className="h-28 shrink-0 overflow-y-auto rounded border border-cyan-900/60 bg-slate-950/80 px-3 py-2" aria-label="事件紀錄">
            <h2 className="mb-1 text-xs tracking-widest text-slate-500">LOG</h2>
            <ul className="space-y-0.5 text-[13px] leading-[18px]">
              {recentLog.map((group, i) => (
                <li key={`${group.turn}-${recentLog.length - i}-${group.message}`}>
                  <span className="font-mono text-slate-600">T{group.turn} </span>
                  {group.message}
                  {group.count > 1 && <span className="font-mono text-slate-500"> ×{group.count}</span>}
                </li>
              ))}
            </ul>
          </section>
        </aside>
      </div>
    </div>
    </>
  );
}
