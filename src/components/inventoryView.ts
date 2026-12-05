import type { GameAction } from '../core/GameEngine';
import type { GameState } from '../core/GameState';
import { EQUIP_SLOTS, equipSlotOf, itemName, type EquipSlot, type ItemId } from '../data/items';
import { refusalOf } from './trial';

export type ItemCategory = 'consumable' | EquipSlot;

export interface InventoryRow {
  item: ItemId;
  name: string;
  count: number;
  category: ItemCategory;
  action: GameAction;
  actionLabel: string;
  /** Why the action would be refused right now (the engine's own words), or null. */
  blockedReason: string | null;
}

export function categoryOf(item: ItemId): ItemCategory {
  return equipSlotOf(item) ?? 'consumable';
}

/** One row per inventory slot, with the action it offers: use a consumable, equip a piece of equipment. */
export function inventoryRows(state: GameState): InventoryRow[] {
  return state.player.inventory.map(({ item, count }) => {
    const category = categoryOf(item);
    const action: GameAction = category === 'consumable' ? { type: 'useItem', item } : { type: 'equip', item };
    return {
      item,
      name: itemName(item),
      count,
      category,
      action,
      actionLabel: category === 'consumable' ? '使用' : '裝備',
      blockedReason: refusalOf(state, action),
    };
  });
}

export interface EquipmentRow {
  slot: EquipSlot;
  slotLabel: string;
  item: ItemId | null;
  name: string | null;
  action: GameAction;
  /** Null for an empty slot (there is nothing to take off) or when taking it off would work. */
  blockedReason: string | null;
}

const SLOT_LABELS: Readonly<Record<EquipSlot, string>> = { weapon: '武器', armor: '防具', chip: '晶片' };

export function equipmentRows(state: GameState): EquipmentRow[] {
  return EQUIP_SLOTS.map((slot) => {
    const item = state.player.equipment[slot];
    const action: GameAction = { type: 'unequip', slot };
    return {
      slot,
      slotLabel: SLOT_LABELS[slot],
      item,
      name: item === null ? null : itemName(item),
      action,
      blockedReason: item === null ? null : refusalOf(state, action),
    };
  });
}
