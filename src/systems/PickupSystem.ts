import { appendLog, type GameState, type GroundItem } from '../core/GameState';
import { samePosition } from '../core/geometry';
import { itemName } from '../data/items';
import { addItem } from './InventorySystem';

/**
 * Picks up what lies on the player's tile, in id order, as far as the
 * inventory has room (a free slot, or a stack of the same consumable below
 * the stack limit). What does not fit stays on the floor with one log line per
 * item. Picking up costs nothing: no item action, no extra movement.
 * Returns `state` itself when nothing lies there. Never mutates `state`.
 */
export function pickUpAt(state: GameState): GameState {
  const here = state.groundItems.filter((item) => samePosition(item.position, state.player.position));
  if (here.length === 0) return state;

  let inventory = state.player.inventory;
  let log = state.log;
  const taken = new Set<number>();
  for (const ground of here) {
    const next = addItem(inventory, ground.item);
    const message = next === null ? `背包已滿，${itemName(ground.item)} 留在地上。` : `撿到 ${itemName(ground.item)}。`;
    log = appendLog({ ...state, log }, message);
    if (next !== null) {
      inventory = next;
      taken.add(ground.id);
    }
  }
  const groundItems: GroundItem[] = state.groundItems.filter((item) => !taken.has(item.id));
  return { ...state, player: { ...state.player, inventory }, groundItems, log };
}
