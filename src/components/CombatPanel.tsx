import { enemyIsInRange } from '../combat/targeting';
import type { GameState } from '../core/GameState';
import { manhattan } from '../core/geometry';
import { enemyDef } from '../data/enemies';
import type { EnemyAiState } from '../entities/Enemy';
import { ENEMY_COLOR, ENEMY_LETTER } from '../rendering/MapRenderer';

const STATE_LABEL: Readonly<Record<EnemyAiState, string>> = { idle: '待命', chase: '追擊', search: '搜尋' };
const STATE_CLASS: Readonly<Record<EnemyAiState, string>> = {
  idle: 'text-slate-400',
  chase: 'text-rose-300',
  search: 'text-amber-300',
};

interface CombatPanelProps {
  state: GameState;
  onAttack: (enemyId: number) => void;
}

/** One line of extra state for the Phase 4 enemies: the boss's HP and phase, the Guardian's stance. */
function enemyNote(state: GameState, enemy: (typeof state.enemies)[number]): string | null {
  if (enemy.kind === 'overseer' && state.boss !== null && state.boss.enemyId === enemy.id) {
    const shielded = state.enemies.some((other) => other.summoned);
    return (
      `HP ${enemy.hp}/${enemy.maxHp} · 第${state.boss.phase}階段` +
      (state.boss.dormant ? ' · 休眠' : '') +
      (shielded ? ' · 召喚物護盾' : '')
    );
  }
  if (enemy.kind === 'guardian' && enemy.guard?.active === true) return '防禦姿態（受到的傷害降為 1）';
  return null;
}

/** Every living enemy on the floor, nearest first, with a button to strike the ones in reach. */
export function CombatPanel({ state, onAttack }: CombatPanelProps) {
  const rows = state.enemies
    .map((enemy) => ({ enemy, distance: manhattan(state.player.position, enemy.position) }))
    .sort((a, b) => a.distance - b.distance || a.enemy.id - b.enemy.id);
  const canStrike =
    state.status === 'playing' &&
    state.player.attacksLeft > 0 &&
    state.player.skillOffer === null &&
    state.pendingEvent === null;

  return (
    <section className="rounded border border-cyan-900/60 bg-slate-950/80 p-3" aria-label="敵人資訊">
      <h2 className="mb-2 text-xs tracking-widest text-slate-500" data-testid="enemy-count">
        ENEMIES · {state.enemies.length}
      </h2>
      {rows.length === 0 ? (
        <p className="text-sm text-slate-500">本層沒有敵人。</p>
      ) : (
        <ul className="max-h-36 space-y-2 overflow-y-auto pr-1">
          {rows.map(({ enemy, distance }) => {
            const inRange = enemyIsInRange(state, enemy);
            const note = enemyNote(state, enemy);
            return (
              <li key={enemy.id} className="text-xs" data-testid={`enemy-${enemy.id}`}>
                <div className="flex items-center gap-2">
                  <span
                    className="flex h-5 w-5 shrink-0 items-center justify-center rounded font-bold text-slate-950"
                    style={{ backgroundColor: ENEMY_COLOR[enemy.kind] }}
                    aria-hidden="true"
                  >
                    {ENEMY_LETTER[enemy.kind]}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-slate-200">{enemyDef(enemy.kind).name}</span>
                  <span className={STATE_CLASS[enemy.aiState]}>{STATE_LABEL[enemy.aiState]}</span>
                  <span className="font-mono text-slate-500">距 {distance}</span>
                  {inRange && (
                    <button
                      type="button"
                      disabled={!canStrike}
                      onClick={(event) => {
                        event.currentTarget.blur();
                        onAttack(enemy.id);
                      }}
                      className="rounded border border-cyan-600 px-2 py-0.5 text-cyan-200 hover:bg-cyan-950 disabled:cursor-not-allowed disabled:border-slate-700 disabled:text-slate-600"
                    >
                      攻擊
                    </button>
                  )}
                </div>
                <div
                  className="mt-1 h-1.5 rounded bg-slate-800"
                  role="meter"
                  aria-label={`${enemyDef(enemy.kind).name} HP`}
                  aria-valuenow={enemy.hp}
                  aria-valuemin={0}
                  aria-valuemax={enemy.maxHp}
                >
                  <div className="h-1.5 rounded bg-rose-500" style={{ width: `${(enemy.hp / enemy.maxHp) * 100}%` }} />
                </div>
                {note !== null && <p className="mt-1 text-[11px] text-rose-200/90">{note}</p>}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
