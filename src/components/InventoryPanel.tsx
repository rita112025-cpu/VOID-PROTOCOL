import { useMemo, type MouseEvent } from 'react';
import type { GameAction } from '../core/GameEngine';
import type { GameState } from '../core/GameState';
import { INVENTORY_CAPACITY } from '../data/balance';
import { equipmentRows, inventoryRows, type ItemCategory } from './inventoryView';

const CATEGORY_CLASS: Readonly<Record<ItemCategory, string>> = {
  consumable: 'bg-emerald-400',
  weapon: 'bg-orange-400',
  armor: 'bg-sky-400',
  chip: 'bg-fuchsia-400',
};

interface PanelProps {
  state: GameState;
  onAction: (action: GameAction) => void;
}

function blurAndRun(event: MouseEvent<HTMLButtonElement>, run: () => void): void {
  event.currentTarget.blur();
  run();
}

/** What is worn, with a button to take each piece off (disabled, with the engine's reason, when that is refused). */
export function EquipmentPanel({ state, onAction }: PanelProps) {
  const rows = useMemo(() => equipmentRows(state), [state]);
  return (
    <section className="rounded border border-cyan-900/60 bg-slate-950/80 p-3" aria-label="裝備">
      <h2 className="mb-2 text-xs tracking-widest text-slate-500">EQUIPMENT</h2>
      <ul className="space-y-1 text-xs">
        {rows.map((row) => (
          <li key={row.slot} className="flex items-center gap-2" data-testid={`slot-${row.slot}`}>
            <span className="w-8 shrink-0 text-slate-500">{row.slotLabel}</span>
            <span className={`min-w-0 flex-1 truncate ${row.item ? 'text-slate-200' : 'text-slate-600'}`}>{row.name ?? '（空）'}</span>
            {row.item && (
              <button
                type="button"
                disabled={row.blockedReason !== null}
                title={row.blockedReason ?? undefined}
                onClick={(event) => blurAndRun(event, () => onAction(row.action))}
                className="rounded border border-slate-600 px-2 py-0.5 text-slate-300 hover:border-cyan-500 disabled:cursor-not-allowed disabled:border-slate-800 disabled:text-slate-600"
              >
                卸下
              </button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The inventory, scrolling when long, with a use or equip button per slot. */
export function InventoryPanel({ state, onAction }: PanelProps) {
  const rows = useMemo(() => inventoryRows(state), [state]);
  return (
    <section className="rounded border border-cyan-900/60 bg-slate-950/80 p-3" aria-label="背包">
      <h2 className="mb-2 text-xs tracking-widest text-slate-500" data-testid="inventory-count">
        INVENTORY · {rows.length}/{INVENTORY_CAPACITY}
      </h2>
      {rows.length === 0 ? (
        <p className="text-sm text-slate-500">背包是空的。走到地上的物品就會撿起來。</p>
      ) : (
        <ul className="max-h-40 space-y-1 overflow-y-auto pr-1 text-xs" data-testid="inventory-list">
          {rows.map((row, index) => (
            <li key={`${row.item}-${index}`} className="flex items-center gap-2">
              <span className={`h-2 w-2 shrink-0 rounded-full ${CATEGORY_CLASS[row.category]}`} aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate text-slate-200">
                {row.name}
                {row.count > 1 && <span className="font-mono text-slate-500"> ×{row.count}</span>}
              </span>
              <button
                type="button"
                disabled={row.blockedReason !== null}
                title={row.blockedReason ?? undefined}
                onClick={(event) => blurAndRun(event, () => onAction(row.action))}
                className="rounded border border-cyan-700 px-2 py-0.5 text-cyan-200 hover:bg-cyan-950 disabled:cursor-not-allowed disabled:border-slate-800 disabled:text-slate-600"
              >
                {row.actionLabel}
              </button>
            </li>
          ))}
        </ul>
      )}
      {rows.some((row) => row.blockedReason !== null) && (
        <p className="mt-2 text-[11px] leading-snug text-slate-500" data-testid="inventory-reason">
          {rows.find((row) => row.blockedReason !== null)!.blockedReason}
        </p>
      )}
    </section>
  );
}
