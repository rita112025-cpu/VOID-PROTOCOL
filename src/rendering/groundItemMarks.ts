import type { GameState } from '../core/GameState';
import type { Position } from '../core/geometry';
import { equipSlotOf, type ItemId } from '../data/items';

export type MarkCategory = 'consumable' | 'weapon' | 'armor' | 'chip';

export interface GroundMark {
  position: Position;
  /** Category of the item that will be picked up first (the lowest id on the tile). */
  category: MarkCategory;
  item: ItemId;
  /** How many items lie on the tile. */
  count: number;
}

/** One mark per tile with items on it, in the order the tiles first appear in the item list. */
export function groundItemMarks(state: GameState): GroundMark[] {
  const byTile = new Map<string, GroundMark>();
  for (const ground of state.groundItems) {
    const key = `${ground.position.x},${ground.position.y}`;
    const existing = byTile.get(key);
    if (existing) {
      existing.count += 1;
      continue;
    }
    byTile.set(key, { position: { ...ground.position }, category: equipSlotOf(ground.item) ?? 'consumable', item: ground.item, count: 1 });
  }
  return [...byTile.values()];
}
