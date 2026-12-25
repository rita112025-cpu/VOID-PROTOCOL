import type { GameState } from '../core/GameState';
import type { Enemy, EnemyAiState } from '../entities/Enemy';

const STATE_LABEL: Readonly<Record<EnemyAiState, string>> = { idle: '待命', chase: '追擊', search: '搜尋' };
const STATE_CLASS: Readonly<Record<EnemyAiState, string>> = {
  idle: 'text-slate-400',
  chase: 'text-rose-300',
  search: 'text-amber-300',
};

export interface EnemyStateView {
  label: string;
  className: string;
}

/**
 * What the enemy list says an enemy is doing. The boss never moves, so it stays
 * 'idle' after it wakes until it is hit; an awake one must not read as waiting.
 */
export function enemyStateView(state: GameState, enemy: Enemy): EnemyStateView {
  const { boss } = state;
  if (boss !== null && boss.enemyId === enemy.id && !boss.dormant && enemy.aiState === 'idle') {
    return { label: '已啟動', className: 'text-rose-300' };
  }
  return { label: STATE_LABEL[enemy.aiState], className: STATE_CLASS[enemy.aiState] };
}
