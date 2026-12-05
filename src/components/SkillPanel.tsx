import { useMemo } from 'react';
import type { GameAction } from '../core/GameEngine';
import type { GameState } from '../core/GameState';
import { skillRows } from './skillView';

interface SkillPanelProps {
  state: GameState;
  onAction: (action: GameAction) => void;
}

/** Learned skills; active ones have a button (Power Strike hits the nearest enemy in reach). */
export function SkillPanel({ state, onAction }: SkillPanelProps) {
  const rows = useMemo(() => skillRows(state), [state]);
  return (
    <section className="rounded border border-cyan-900/60 bg-slate-950/80 p-3" aria-label="技能">
      <h2 className="mb-2 text-xs tracking-widest text-slate-500">SKILLS</h2>
      {rows.length === 0 ? (
        <p className="text-sm text-slate-500">升級時可以學會技能。</p>
      ) : (
        <ul className="space-y-2 text-xs">
          {rows.map((row) => (
            <li key={row.skill} data-testid={`skill-${row.skill}`}>
              <div className="flex items-center gap-2">
                <span className="min-w-0 flex-1 truncate text-slate-200">
                  {row.name} <span className="font-mono text-slate-500">Lv {row.level}</span>
                </span>
                {row.passive ? (
                  <span className="text-slate-500">被動</span>
                ) : (
                  <button
                    type="button"
                    disabled={row.blockedReason !== null}
                    title={row.blockedReason ?? undefined}
                    onClick={(event) => {
                      event.currentTarget.blur();
                      if (row.action) onAction(row.action);
                    }}
                    className="rounded border border-amber-600 px-2 py-0.5 text-amber-200 hover:bg-amber-950 disabled:cursor-not-allowed disabled:border-slate-800 disabled:text-slate-600"
                  >
                    使用
                  </button>
                )}
              </div>
              <p className="mt-0.5 text-[11px] text-slate-500">{row.description}</p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
