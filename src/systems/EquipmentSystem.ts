import { appendLog, type GameState } from '../core/GameState';
import { CONSUMABLE_DEFS, equipSlotOf, isConsumableId, itemName, type EquipSlot, type ItemId } from '../data/items';
import type { Equipment, PlayerState } from '../entities/Player';
import { addItem, removeItem } from './InventorySystem';
import { effectiveStats } from './StatsSystem';

/** A refused action changes nothing but the log (it never costs a resource or a turn). */
function refuse(state: GameState, message: string): GameState {
  return { ...state, log: appendLog(state, message) };
}

/**
 * Uses one consumable from the inventory (one item action per turn).
 *
 * Refused (log line only) when the item is not a consumable, is not carried,
 * no item action is left this turn, or it would do nothing: HP, oxygen or
 * energy already full, or the effect (Rebreather) is already running.
 */
export function useItem(state: GameState, item: ItemId): GameState {
  const { player } = state;
  if (!isConsumableId(item)) return refuse(state, '這不是可以使用的消耗品。');
  const remaining = removeItem(player.inventory, item);
  if (remaining === null) return refuse(state, '背包裡沒有這個物品。');
  if (player.itemUsesLeft <= 0) return refuse(state, '本回合已經使用過物品，請結束回合。');

  const def = CONSUMABLE_DEFS[item];
  const { stats } = player;
  let used: PlayerState;
  let message: string;
  switch (def.effect) {
    case 'heal-hp': {
      if (stats.hp >= stats.maxHp) return refuse(state, 'HP 已滿，不需要使用。');
      const hp = Math.min(stats.maxHp, stats.hp + def.amount);
      used = { ...player, stats: { ...stats, hp } };
      message = `使用 ${def.name}，HP +${hp - stats.hp}（HP ${hp}/${stats.maxHp}）。`;
      break;
    }
    case 'restore-oxygen': {
      if (stats.oxygen >= stats.maxOxygen) return refuse(state, '氧氣已滿，不需要使用。');
      const oxygen = Math.min(stats.maxOxygen, stats.oxygen + def.amount);
      used = { ...player, stats: { ...stats, oxygen } };
      message = `使用 ${def.name}，氧氣 +${oxygen - stats.oxygen}（氧氣 ${oxygen}/${stats.maxOxygen}）。`;
      break;
    }
    case 'restore-energy': {
      if (stats.energy >= stats.maxEnergy) return refuse(state, '能源已滿，不需要使用。');
      const energy = Math.min(stats.maxEnergy, stats.energy + def.amount);
      used = { ...player, stats: { ...stats, energy } };
      message = `使用 ${def.name}，能源 +${energy - stats.energy}（能源 ${energy}/${stats.maxEnergy}）。`;
      break;
    }
    case 'start-effect': {
      if (player.effects.some((effect) => effect.kind === def.kind)) return refuse(state, `${def.name} 的效果還在進行中。`);
      used = { ...player, effects: [...player.effects, { kind: def.kind, turnsLeft: def.turns }] };
      message = `使用 ${def.name}，效果持續 ${def.turns} 回合。`;
      break;
    }
  }
  const next: GameState = { ...state, player: { ...used, inventory: remaining, itemUsesLeft: player.itemUsesLeft - 1 } };
  return { ...next, log: appendLog(next, message) };
}

/**
 * After the equipment changed: this turn's resources are only ever lowered to
 * what the new equipment allows, never raised. A change of weapon also uses up
 * the rest of this turn's attacks ("swapping weapons takes time"); otherwise one
 * shot with a Rifle and a swap to a Blade would give a second attack in a turn.
 */
function afterEquipmentChange(player: PlayerState, changedSlot: EquipSlot): PlayerState {
  const effective = effectiveStats(player);
  return {
    ...player,
    movesLeft: Math.min(player.movesLeft, effective.movement),
    attacksLeft: changedSlot === 'weapon' ? 0 : Math.min(player.attacksLeft, effective.attacksPerTurn),
  };
}

/**
 * Equips a piece of equipment from the inventory into its slot; whatever was
 * there goes back to the inventory (there is always room: the new piece just left it).
 * Uses this turn's item action.
 */
export function equip(state: GameState, item: ItemId): GameState {
  const { player } = state;
  const slot = equipSlotOf(item);
  if (slot === null) return refuse(state, '這不是可以裝備的物品。');
  const remaining = removeItem(player.inventory, item);
  if (remaining === null) return refuse(state, '背包裡沒有這個物品。');
  if (player.itemUsesLeft <= 0) return refuse(state, '本回合已經使用過物品，請結束回合。');

  const previous = player.equipment[slot];
  const inventory = previous === null ? remaining : addItem(remaining, previous);
  if (inventory === null) return refuse(state, '背包已滿，無法換裝。');

  const equipment: Equipment = { ...player.equipment, [slot]: item };
  const changed = afterEquipmentChange({ ...player, equipment, inventory, itemUsesLeft: player.itemUsesLeft - 1 }, slot);
  const next: GameState = { ...state, player: changed };
  return { ...next, log: appendLog(next, `裝備 ${itemName(item)}。`) };
}

/** Takes the equipment off a slot and puts it in the inventory. Uses this turn's item action. */
export function unequip(state: GameState, slot: EquipSlot): GameState {
  const { player } = state;
  const worn = player.equipment[slot];
  if (worn === null) return refuse(state, '這個欄位沒有裝備。');
  if (player.itemUsesLeft <= 0) return refuse(state, '本回合已經使用過物品，請結束回合。');
  const inventory = addItem(player.inventory, worn);
  if (inventory === null) return refuse(state, '背包已滿，無法卸下裝備。');

  const equipment: Equipment = { ...player.equipment, [slot]: null };
  const changed = afterEquipmentChange({ ...player, equipment, inventory, itemUsesLeft: player.itemUsesLeft - 1 }, slot);
  const next: GameState = { ...state, player: changed };
  return { ...next, log: appendLog(next, `卸下 ${itemName(worn)}。`) };
}
