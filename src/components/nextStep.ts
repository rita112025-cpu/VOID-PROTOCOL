import { nearestTarget } from '../combat/targeting';
import type { GameState } from '../core/GameState';
import { samePosition, type Position } from '../core/geometry';
import { enemyDef } from '../data/enemies';
import { equipSlotOf, itemName, type ItemId } from '../data/items';
import { bossOverlay } from '../rendering/bossOverlays';
import { effectiveStats } from '../systems/StatsSystem';
import { getRoom, roomAt, roomContains } from '../world/GameMap';
import { ROOM_LEGEND } from './helpContent';
import { inventoryRows } from './inventoryView';
import { oxygenAlert } from './playerView';
import { refusalOf } from './trial';

/** HP at or below this share of the maximum brings up the Medkit hint. Only a hint: no rule depends on it. */
export const LOW_HP_PERCENT = 50;

export type NextStepId =
  | 'leave-lock'
  | 'leave-blast'
  | 'heal'
  | 'oxygen'
  | 'boss-room'
  | 'attack'
  | 'equip'
  | 'end-turn'
  | 'exit'
  | 'attack-used'
  | 'move'
  | 'find-weapon'
  | 'approach-boss'
  | 'go-to-boss';

export interface NextStep {
  id: NextStepId;
  text: string;
  /** The inventory item the text asks to press, so the screen can scroll to it. */
  item?: ItemId;
}

function isWeapon(item: ItemId): boolean {
  return equipSlotOf(item) === 'weapon';
}

/**
 * The one thing worth telling a new player right now, or null when the game is
 * over or a dialog is waiting. The first match wins, so the order below is the
 * priority: danger, then what can be done this turn, then where to go. A hint
 * to press something is only given when the engine would accept it.
 */
export function nextStep(state: GameState): NextStep | null {
  if (state.status !== 'playing' || state.pendingEvent !== null || state.player.skillOffer !== null) return null;
  const { player } = state;
  const here = player.position;
  const canMove = player.movesLeft > 0;
  const standsOn = (tiles: readonly Position[]): boolean => tiles.some((tile) => samePosition(tile, here));

  const boss = bossOverlay(state);
  if (canMove && boss?.telegraph && standsOn(boss.telegraph)) return { id: 'leave-lock', text: '結束回合前，離開所有紅格。' };
  if (canMove && boss?.blast && (standsOn(boss.blast.inner) || standsOn(boss.blast.outer))) {
    return { id: 'leave-blast', text: 'Boss 要引爆了，離開標示範圍。' };
  }

  const usable = inventoryRows(state).filter((row) => row.blockedReason === null);
  if (player.stats.hp * 100 <= player.stats.maxHp * LOW_HP_PERCENT && usable.some((row) => row.item === 'medkit')) {
    return { id: 'heal', text: `血量偏低，使用 ${itemName('medkit')}。`, item: 'medkit' };
  }
  if (oxygenAlert(player) !== 'none' && usable.some((row) => row.item === 'oxygen-canister')) {
    return { id: 'oxygen', text: `氧氣偏低，使用 ${itemName('oxygen-canister')}。`, item: 'oxygen-canister' };
  }

  const inBossRoom = roomContains(getRoom(state.map, state.map.bossRoomId), here);
  if (inBossRoom && boss?.dormant) return { id: 'boss-room', text: `${ROOM_LEGEND.boss.name}：出現紅格就要離開。` };

  const target = state.enemies.find((enemy) => enemy.id === nearestTarget(state));
  if (target && refusalOf(state, { type: 'attack', targetId: target.id }) === null) {
    return { id: 'attack', text: `${enemyDef(target.kind).name} 在射程內，按 F 攻擊。` };
  }

  const wearable = usable.find((row) => row.category !== 'consumable' && player.equipment[row.category] === null);
  if (wearable) return { id: 'equip', text: `背包有 ${wearable.name}，按「裝備」。`, item: wearable.item };

  if (!canMove) return { id: 'end-turn', text: '移動力用完，按空白鍵結束回合。' };
  if (state.floorBossDefeated) return { id: 'exit', text: 'Boss 倒下了，走到出口。' };
  if (target && player.attacksLeft === 0) return { id: 'attack-used', text: '攻擊用完，可按空白鍵結束回合。' };
  if (state.turn === 1 && player.movesLeft === effectiveStats(player).movement) return { id: 'move', text: '按方向鍵移動。' };

  const armed = player.equipment.weapon !== null || player.inventory.some(({ item }) => isWeapon(item));
  const weaponWaits = state.groundItems.some(({ item, position }) => isWeapon(item) && roomAt(state.map, position)?.type === 'supply');
  if (!armed && weaponWaits) return { id: 'find-weapon', text: `還沒有武器，先找${ROOM_LEGEND.supply.colourName}${ROOM_LEGEND.supply.name}。` };

  if (inBossRoom) return { id: 'approach-boss', text: '靠近 Boss，再按 F 攻擊。' };
  return { id: 'go-to-boss', text: `前往${ROOM_LEGEND.boss.colourName}的 ${ROOM_LEGEND.boss.name}。` };
}
