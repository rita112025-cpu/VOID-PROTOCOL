import { INVENTORY_CAPACITY, STACK_LIMIT } from '../data/balance';
import { isConsumableId, type ItemId } from '../data/items';
import type { InventoryStack } from '../entities/Player';

/** How many of `item` the inventory holds. */
export function countOf(inventory: readonly InventoryStack[], item: ItemId): number {
  return inventory.reduce((total, slot) => (slot.item === item ? total + slot.count : total), 0);
}

/**
 * Adds one `item`. A consumable joins its existing stack (up to the stack limit;
 * a full stack takes no more, since one consumable never occupies two slots) or
 * starts a new slot; each piece of equipment takes a slot of its own. Returns
 * null when it does not fit. Never mutates `inventory`.
 */
export function addItem(inventory: readonly InventoryStack[], item: ItemId): InventoryStack[] | null {
  if (isConsumableId(item)) {
    const index = inventory.findIndex((slot) => slot.item === item);
    if (index >= 0) {
      const slot = inventory[index] as InventoryStack;
      if (slot.count >= STACK_LIMIT) return null;
      return inventory.map((other, i) => (i === index ? { ...other, count: other.count + 1 } : { ...other }));
    }
  }
  if (inventory.length >= INVENTORY_CAPACITY) return null;
  return [...inventory.map((slot) => ({ ...slot })), { item, count: 1 }];
}

/**
 * Removes one `item` (the first slot holding it); a slot that reaches 0 is
 * dropped. Returns null when the inventory holds none. Never mutates `inventory`.
 */
export function removeItem(inventory: readonly InventoryStack[], item: ItemId): InventoryStack[] | null {
  const index = inventory.findIndex((slot) => slot.item === item);
  if (index < 0) return null;
  const slot = inventory[index] as InventoryStack;
  return inventory.flatMap((other, i) => {
    if (i !== index) return [{ ...other }];
    return slot.count > 1 ? [{ ...other, count: other.count - 1 }] : [];
  });
}
