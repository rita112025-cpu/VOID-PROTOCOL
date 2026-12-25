import type { GameState } from '../core/GameState';
import type { SaveResult, SaveSystem } from '../systems/SaveSystem';

/** Only a run still being played may be saved by hand: a finished one can never be resumed. */
export function canSaveManually(state: GameState): boolean {
  return state.status === 'playing';
}

/** Writes the manual slot, or returns null without touching it when the run is over. */
export function saveManually(saves: SaveSystem, state: GameState): SaveResult | null {
  return canSaveManually(state) ? saves.save('manual', state) : null;
}
