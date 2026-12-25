import type { GameState } from '../core/GameState';
import { ITEM_USES_PER_TURN } from '../entities/Player';
import { xpToNext } from '../systems/ExperienceSystem';
import { activeEffects, oxygenAlert, oxygenWarning, playerSummary, type ShownStat } from './playerView';

interface StatBarProps {
  label: string;
  value: number;
  max: number;
  barClass: string;
}

function StatBar({ label, value, max, barClass }: StatBarProps) {
  const percent = max > 0 ? Math.max(0, Math.min(100, (value / max) * 100)) : 0;
  return (
    <div className="flex items-center gap-2 text-xs">
      <span className="w-14 shrink-0 tracking-wider text-slate-400">{label}</span>
      <div
        className="h-2 min-w-0 flex-1 rounded bg-slate-800"
        role="meter"
        aria-label={label}
        aria-valuenow={value}
        aria-valuemin={0}
        aria-valuemax={max}
      >
        <div className={`h-2 rounded ${barClass}`} style={{ width: `${percent}%` }} />
      </div>
      <span className="w-14 shrink-0 text-right font-mono text-slate-200">
        {value}/{max}
      </span>
    </div>
  );
}

/** "7 (5+2)" when equipment adds to the base value, else just the value. */
function Shown({ stat, testId }: { stat: ShownStat; testId: string }) {
  return (
    <dd className="text-right font-mono" data-testid={testId}>
      {stat.value}
      {stat.bonus !== 0 && (
        <span className="text-slate-500">
          {' '}
          ({stat.base}
          {stat.bonus > 0 ? '+' : ''}
          {stat.bonus})
        </span>
      )}
    </dd>
  );
}

interface StatusPanelProps {
  state: GameState;
}

export function StatusPanel({ state }: StatusPanelProps) {
  const { stats } = state.player;
  const summary = playerSummary(state.player);
  const alert = oxygenAlert(state.player);
  // Only useful while something can still be done about it; the end card needs the room afterwards.
  const warning = state.status === 'playing' ? oxygenWarning(state.player) : null;
  const effects = activeEffects(state.player);
  const next = xpToNext(stats.level);
  return (
    <section className="shrink-0 space-y-1.5 rounded border border-cyan-900/60 bg-slate-950/80 px-3 py-2" aria-label="角色狀態">
      <StatBar label="HP" value={stats.hp} max={stats.maxHp} barClass="bg-rose-500" />
      <StatBar
        label="OXYGEN"
        value={stats.oxygen}
        max={stats.maxOxygen}
        barClass={alert === 'none' ? 'bg-sky-400' : alert === 'low' ? 'bg-amber-400' : 'bg-rose-500'}
      />
      {warning && (
        <p
          role="alert"
          data-testid="oxygen-warning"
          className={`rounded border px-2 py-1 text-xs ${
            alert === 'critical' ? 'border-rose-600 bg-rose-950/60 text-rose-200' : 'border-amber-600 bg-amber-950/40 text-amber-200'
          }`}
        >
          {warning}
        </p>
      )}
      <StatBar label="ENERGY" value={stats.energy} max={stats.maxEnergy} barClass="bg-amber-400" />
      {effects.length > 0 && (
        <p className="text-xs text-sky-300" data-testid="effects">
          {effects.map((effect) => `${effect.label}：剩 ${effect.turnsLeft} 回合`).join('　')}
        </p>
      )}
      <dl className="grid grid-cols-[auto_1fr_auto_1fr] gap-x-2 gap-y-0.5 pt-1 text-xs whitespace-nowrap">
        <dt className="text-slate-500">攻擊</dt>
        <Shown stat={summary.attack} testId="attack" />
        <dt className="text-slate-500">防禦</dt>
        <Shown stat={summary.defense} testId="defense" />
        <dt className="text-slate-500">移動力</dt>
        <dd className="text-right font-mono" data-testid="moves-left">
          {summary.movesLeft}/{summary.movement}
        </dd>
        <dt className="text-slate-500">攻擊次數</dt>
        <dd className="text-right font-mono" data-testid="attacks-left">
          {summary.attacksLeft}/{summary.attacksPerTurn}
        </dd>
        <dt className="text-slate-500">物品行動</dt>
        <dd className="text-right font-mono" data-testid="item-uses-left">
          {summary.itemUsesLeft}/{ITEM_USES_PER_TURN}
        </dd>
        <dt className="text-slate-500">等級</dt>
        <dd className="text-right font-mono" data-testid="level">
          Lv {stats.level}（{stats.experience}
          {Number.isFinite(next) ? `/${next}` : ''} XP）
        </dd>
      </dl>
    </section>
  );
}
