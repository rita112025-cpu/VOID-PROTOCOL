import type { GameState } from '../core/GameState';
import { keyToIntent, type Intent, type KeyInfo } from './input';
import { offerIndexForKey } from './offerInput';

/**
 * Which dialog, if any, owns the keyboard right now: the pending event first,
 * then a skill offer (docs/PHASE4_PLAN.md 8). The two never coexist; the order
 * is defensive, so a tampered save with both still answers the event first.
 */
export function pendingDialog(state: GameState): 'event' | 'skill' | null {
  if (state.pendingEvent !== null) return 'event';
  if (state.player.skillOffer !== null) return 'skill';
  return null;
}

/**
 * The option index a number key picks in the dialog that owns the keyboard,
 * or null when no dialog is open or the key is not an option key. Any other
 * key is ignored by the caller: it must not reach the game shortcuts, and it
 * must not be logged.
 */
export function dialogOptionIndex(state: GameState, info: KeyInfo): number | null {
  const dialog = pendingDialog(state);
  if (dialog === null) return null;
  const count = dialog === 'event' ? 3 : state.player.skillOffer!.length;
  return offerIndexForKey(info, count);
}

/**
 * What a key means for the game itself. Null while anything lies in front of
 * it: the help, a pending dialog or the end of the run.
 */
export function gameIntent(state: GameState, info: KeyInfo, helpOpen: boolean): Intent | null {
  if (helpOpen || pendingDialog(state) !== null || state.status !== 'playing') return null;
  return keyToIntent(info);
}
