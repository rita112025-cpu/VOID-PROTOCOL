import type { GameState } from '../core/GameState';
import { hasGameplayChange } from '../core/stateChange';
import type { SaveResult, SaveSystem } from './SaveSystem';

export type AutosaveOutcome =
  /** Nothing in the game changed since `baseline`; the auto slot was not touched. */
  | { written: false }
  | { written: true; result: SaveResult };

/**
 * Writes the auto slot only when `next` really differs from `baseline`
 * (the loaded state, or the last state written). Opening a game, loading a
 * save or a rejected action never overwrites the auto slot on its own.
 */
export function autosaveOnChange(saves: SaveSystem, baseline: GameState, next: GameState): AutosaveOutcome {
  if (!hasGameplayChange(baseline, next)) return { written: false };
  return { written: true, result: saves.save('auto', next) };
}
