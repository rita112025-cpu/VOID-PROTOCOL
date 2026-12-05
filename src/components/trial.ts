import { applyAction, type GameAction } from '../core/GameEngine';
import type { GameState } from '../core/GameState';
import { hasGameplayChange } from '../core/stateChange';

/**
 * Why `action` would be refused right now, or null when it would go through.
 * The answer comes from the engine itself: the action is tried on the current
 * state (applyAction is pure and draws no random number for a refusal) and a
 * refusal is the one log line the engine writes. So a button and the engine can
 * never disagree about what is allowed.
 */
export function refusalOf(state: GameState, action: GameAction): string | null {
  const next = applyAction(state, action);
  if (hasGameplayChange(state, next)) return null;
  // Compare the last entry, not the length: the log keeps only its last MAX_LOG_ENTRIES, so once it is full a
  // refusal adds a line without making it longer. appendLog always creates a new last entry.
  const last = next.log.at(-1);
  if (last !== undefined && last !== state.log.at(-1)) return last.message;
  return state.status === 'playing' ? '目前無法執行。' : '遊戲已結束。';
}
