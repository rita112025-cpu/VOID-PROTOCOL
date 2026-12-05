/**
 * Item table: consumables, the special survival item and every piece of
 * equipment (docs/PHASE3_PLAN.md, section 4). Ids are stable strings that saves
 * refer to; published ids are never removed or renamed.
 */
import {
  ARMOR_DEFS,
  ARMOR_IDS,
  CHIP_DEFS,
  CHIP_IDS,
  WEAPON_DEFS,
  WEAPON_IDS,
  type ArmorId,
  type ChipId,
  type WeaponId,
} from './weapons';

export type ConsumableId = 'medkit' | 'oxygen-canister' | 'energy-cell' | 'rebreather';
export type EquipmentId = WeaponId | ArmorId | ChipId;
export type ItemId = ConsumableId | EquipmentId;

/** Timed effects an item can start; saved on the player. */
export type EffectKind = 'rebreather';
export const EFFECT_KINDS: readonly EffectKind[] = ['rebreather'];

export const CONSUMABLE_IDS: readonly ConsumableId[] = ['medkit', 'oxygen-canister', 'energy-cell', 'rebreather'];
export const EQUIPMENT_IDS: readonly EquipmentId[] = [...WEAPON_IDS, ...ARMOR_IDS, ...CHIP_IDS];
export const ITEM_IDS: readonly ItemId[] = [...CONSUMABLE_IDS, ...EQUIPMENT_IDS];

export type ConsumableDef =
  | { name: string; effect: 'heal-hp' | 'restore-oxygen' | 'restore-energy'; amount: number }
  | { name: string; effect: 'start-effect'; kind: EffectKind; turns: number };

export const CONSUMABLE_DEFS: Readonly<Record<ConsumableId, ConsumableDef>> = {
  medkit: { name: 'Medkit', effect: 'heal-hp', amount: 12 },
  'oxygen-canister': { name: 'Oxygen Canister', effect: 'restore-oxygen', amount: 40 },
  'energy-cell': { name: 'Energy Cell', effect: 'restore-energy', amount: 10 },
  rebreather: { name: 'Rebreather', effect: 'start-effect', kind: 'rebreather', turns: 15 },
};

export type EquipSlot = 'weapon' | 'armor' | 'chip';
export const EQUIP_SLOTS: readonly EquipSlot[] = ['weapon', 'armor', 'chip'];

/** The slot a piece of equipment goes in, or null for anything that is not equipment. */
export function equipSlotOf(id: ItemId): EquipSlot | null {
  if ((WEAPON_IDS as readonly string[]).includes(id)) return 'weapon';
  if ((ARMOR_IDS as readonly string[]).includes(id)) return 'armor';
  if ((CHIP_IDS as readonly string[]).includes(id)) return 'chip';
  return null;
}

export function isConsumableId(id: unknown): id is ConsumableId {
  return typeof id === 'string' && (CONSUMABLE_IDS as readonly string[]).includes(id);
}

export function isItemId(id: unknown): id is ItemId {
  return typeof id === 'string' && (ITEM_IDS as readonly string[]).includes(id);
}

/** English display name of any item. */
export function itemName(item: ItemId): string {
  if (isConsumableId(item)) return CONSUMABLE_DEFS[item].name;
  const slot = equipSlotOf(item);
  if (slot === 'weapon') return WEAPON_DEFS[item as WeaponId].name;
  if (slot === 'armor') return ARMOR_DEFS[item as ArmorId].name;
  return CHIP_DEFS[item as ChipId].name;
}
