import type { GameState } from '../../src/core/GameState';
import { isConsumableId, type ItemId } from '../../src/data/items';
import type { Equipment, InventoryStack, PlayerState, PlayerStats } from '../../src/entities/Player';
import { validateGameState } from '../../src/systems/SaveSchema';

export interface PlayerPatch extends Partial<Omit<PlayerState, 'stats' | 'equipment'>> {
  stats?: Partial<PlayerStats>;
  equipment?: Partial<Equipment>;
}

/** The same state with the given player fields replaced (stats and equipment are merged field by field). */
export function withPlayer(state: GameState, patch: PlayerPatch): GameState {
  const { stats, equipment, ...rest } = patch;
  return {
    ...state,
    player: {
      ...state.player,
      ...rest,
      stats: { ...state.player.stats, ...stats },
      equipment: { ...state.player.equipment, ...equipment },
    },
  };
}

/** One slot per item: consumables with the given count (default 1), equipment one slot each. */
export function carrying(state: GameState, items: Array<ItemId | [ItemId, number]>): GameState {
  const inventory: InventoryStack[] = items.map((entry) => {
    const [item, count] = Array.isArray(entry) ? entry : [entry, 1];
    return { item, count: isConsumableId(item) ? count : 1 };
  });
  return withPlayer(state, { inventory });
}

/** The state after a JSON round trip, which is what a save and load produces. */
export function viaJson(state: GameState): unknown {
  return JSON.parse(JSON.stringify(state));
}

/** Asserts the state would be accepted when loaded from a save; returns it for chaining. */
export function expectSavable(state: GameState): GameState {
  const problem = validateGameState(viaJson(state));
  if (problem) throw new Error(`state is not savable: ${problem}`);
  return state;
}

/** True when the action changed nothing but the log (and added exactly one line). */
export function onlyLogged(before: GameState, after: GameState): boolean {
  return JSON.stringify({ ...after, log: before.log }) === JSON.stringify(before) && after.log.length === before.log.length + 1;
}
