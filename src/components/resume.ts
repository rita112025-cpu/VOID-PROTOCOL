import type { GameState } from '../core/GameState';
import type { LoadResult } from '../systems/SaveSystem';

/** The state the main menu may continue from: only a readable save of a run still being played. */
export function resumable(result: LoadResult): GameState | null {
  return result.kind === 'ok' && result.state.status === 'playing' ? result.state : null;
}
