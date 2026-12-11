/**
 * Fixed-strategy bots for the balance simulation (docs/PHASE3_PLAN.md, section 8.2).
 * Test tooling only, never part of the game. Every decision is a pure function of
 * the game state, so a run is as repeatable as the engine itself.
 */
import { calculateDamage } from '../../src/combat/DamageCalculator';
import { reachProblem } from '../../src/combat/targeting';
import type { GameAction } from '../../src/core/GameEngine';
import type { GameState } from '../../src/core/GameState';
import { DIRECTIONS, manhattan, samePosition, step, type Direction, type Position } from '../../src/core/geometry';
import { ENEMY_DEFS } from '../../src/data/enemies';
import { equipSlotOf, type ItemId } from '../../src/data/items';
import { SKILL_DEFS } from '../../src/data/skills';
import { ARMOR_DEFS, WEAPON_DEFS, type ArmorId, type WeaponId } from '../../src/data/weapons';
import type { Enemy } from '../../src/entities/Enemy';
import { eventRefusal, eventWorstHpLoss } from '../../src/systems/EventSystem';
import { addItem } from '../../src/systems/InventorySystem';
import { effectiveStats } from '../../src/systems/StatsSystem';
import { tileIndex } from '../../src/world/GameMap';
import { distanceField, findPath } from '../../src/world/Pathfinding';

export type BotKind = 'explorer' | 'looter' | 'fighter';
export const BOT_KINDS: readonly BotKind[] = ['explorer', 'looter', 'fighter'];

/** Health share (in percent) under which a bot uses a Medkit, and oxygen under which it uses a canister. */
export const HEAL_BELOW_PERCENT = 50;
export const OXYGEN_BELOW = 25;

/** Defense of the Combat Robot, the reference target when comparing weapons. */
const REFERENCE_DEFENSE = ENEMY_DEFS.robot.defense;

export function exitTile(state: GameState): Position {
  const index = state.map.tiles.indexOf('exit');
  return { x: index % state.map.width, y: Math.floor(index / state.map.width) };
}

function has(state: GameState, item: ItemId): boolean {
  return state.player.inventory.some((slot) => slot.item === item);
}

/** Expected damage per turn of a weapon (or bare hands) against a Robot, for the current base attack. */
export function weaponScore(state: GameState, weapon: WeaponId | null): number {
  const base = state.player.stats.attack;
  if (weapon === null) return calculateDamage(base, REFERENCE_DEFENSE);
  const def = WEAPON_DEFS[weapon];
  if (def.energyCost > state.player.stats.energy) return 0;
  return calculateDamage(base + def.attackBonus, REFERENCE_DEFENSE) * def.attacksPerTurn;
}

function armorScore(armor: ArmorId | null): number {
  if (armor === null) return 0;
  const def = ARMOR_DEFS[armor];
  // A shield counts like one point of defense: it only helps while energy lasts.
  return def.defenseBonus + (def.shieldEnergyCost > 0 ? 1 : 0) - def.movementPenalty * 0.5;
}

/**
 * An answer to a pending event (docs/PHASE4_PLAN.md 9.1). The Explorer always takes C (the option without a
 * cost; for the rogue turret the cheapest one). The Looter and the Fighter take A, else B, the first that is
 * usable and whose worst case leaves at least half of their max HP; otherwise C. The worst case comes from
 * the engine (`eventWorstHpLoss`), never from trying the option: that would peek at this room's real outcome.
 */
export function eventChoice(state: GameState, kind: BotKind): GameAction | null {
  const pending = state.pendingEvent;
  if (pending === null) return null;
  if (kind === 'explorer') return { type: 'chooseEvent', option: 'C' };
  const { hp, maxHp } = state.player.stats;
  const budget = hp - Math.ceil(maxHp / 2);
  for (const option of ['A', 'B'] as const) {
    if (eventRefusal(state, option) === null && eventWorstHpLoss(state, pending.kind, option) <= budget) {
      return { type: 'chooseEvent', option };
    }
  }
  return { type: 'chooseEvent', option: 'C' };
}

/** A skill choice: always the first offered skill. */
export function skillChoice(state: GameState): GameAction | null {
  const offer = state.player.skillOffer;
  return offer === null ? null : { type: 'chooseSkill', skill: offer[0]! };
}

/** Medkit under half health, Oxygen Canister under the oxygen threshold (one item action per turn). */
export function survivalAction(state: GameState): GameAction | null {
  const { stats, itemUsesLeft } = state.player;
  if (itemUsesLeft <= 0) return null;
  if (stats.hp * 100 < stats.maxHp * HEAL_BELOW_PERCENT && has(state, 'medkit')) return { type: 'useItem', item: 'medkit' };
  if (stats.oxygen < OXYGEN_BELOW && has(state, 'oxygen-canister')) return { type: 'useItem', item: 'oxygen-canister' };
  return null;
}

/** Equips what is carried when the slot is empty or the new piece is better (weapons by damage per turn). */
export function equipAction(state: GameState): GameAction | null {
  const { player } = state;
  if (player.itemUsesLeft <= 0) return null;
  for (const { item } of player.inventory) {
    const slot = equipSlotOf(item);
    if (slot === null) continue;
    const worn = player.equipment[slot];
    if (worn === null) return { type: 'equip', item };
    if (slot === 'weapon' && weaponScore(state, item as WeaponId) > weaponScore(state, worn as WeaponId)) return { type: 'equip', item };
    if (slot === 'armor' && armorScore(item as ArmorId) > armorScore(worn as ArmorId)) return { type: 'equip', item };
  }
  return null;
}

/** Enemies the bot is willing to hit: the Explorer only those already after it. */
function wantsToFight(kind: BotKind, enemy: Enemy): boolean {
  return kind !== 'explorer' || enemy.aiState !== 'idle';
}

/** The nearest enemy in reach that the bot wants to fight (lowest id among equals). */
export function attackTarget(state: GameState, kind: BotKind): Enemy | null {
  let best: Enemy | null = null;
  for (const enemy of state.enemies) {
    if (!wantsToFight(kind, enemy) || reachProblem(state, enemy) !== null) continue;
    const distance = manhattan(state.player.position, enemy.position);
    if (best === null || distance < manhattan(state.player.position, best.position)) best = enemy;
  }
  return best;
}

/** Attack, or a skill when it is clearly worth it (a strong single hit on a tough target, or a wave over two foes). */
export function attackAction(state: GameState, kind: BotKind): GameAction | null {
  const { player } = state;
  if (player.attacksLeft <= 0) return null;
  const target = attackTarget(state, kind);
  if (target === null) return null;
  const level = (id: 'power-strike' | 'pulse-wave') => player.skills.find((s) => s.id === id)?.level ?? 0;

  const wave = level('pulse-wave');
  if (wave > 0) {
    const def = SKILL_DEFS['pulse-wave'].levels[wave - 1]!;
    const near = state.enemies.filter((e) => manhattan(e.position, player.position) <= (def.effects.range ?? 1)).length;
    if (near >= 2 && player.stats.energy >= def.energy) return { type: 'useSkill', skill: 'pulse-wave' };
  }
  const strike = level('power-strike');
  if (strike > 0) {
    const def = SKILL_DEFS['power-strike'].levels[strike - 1]!;
    const plain = calculateDamage(effectiveStats(player).attack, target.defense);
    if (target.hp > plain && player.stats.energy >= def.energy) return { type: 'useSkill', skill: 'power-strike', targetId: target.id };
  }
  return { type: 'attack', targetId: target.id };
}

/** Where the bot wants to go now. */
export function goalOf(state: GameState, kind: BotKind): Position {
  const here = state.player.position;
  if (kind === 'looter') {
    const reach = distanceField(state.map, here);
    let best: Position | null = null;
    let bestDistance = Infinity;
    for (const ground of state.groundItems) {
      const distance = reach[tileIndex(state.map, ground.position)] ?? -1;
      if (distance < 0 || addItem(state.player.inventory, ground.item) === null) continue;
      if (distance < bestDistance) {
        best = ground.position;
        bestDistance = distance;
      }
    }
    if (best !== null) return best;
  }
  if (kind === 'fighter' && state.enemies.length > 0) {
    const reach = distanceField(state.map, here);
    let best = state.enemies[0]!;
    for (const enemy of state.enemies) {
      const d = reach[tileIndex(state.map, enemy.position)] ?? -1;
      const b = reach[tileIndex(state.map, best.position)] ?? -1;
      if (d >= 0 && (b < 0 || d < b)) best = enemy;
    }
    return best.position;
  }
  return exitTile(state);
}

/**
 * The first step of the shortest path to `goal` (walls only), or null when there is
 * none or an enemy stands on it. Enemies are not routed around on purpose: a route
 * that dodges moving enemies changes every turn and makes the bot walk back and
 * forth; an enemy in the way is fought instead (see `decide`).
 */
export function stepToward(state: GameState, goal: Position): Direction | null {
  const here = state.player.position;
  if (samePosition(here, goal)) return null;
  const occupied = (pos: Position) => state.enemies.some((enemy) => samePosition(enemy.position, pos));
  const path = findPath(state.map, here, goal);
  const next = path?.[0];
  if (next === undefined || occupied(next)) return null;
  return DIRECTIONS.find((direction) => samePosition(step(here, direction), next)) ?? null;
}

/** One decision: event answer, skill choice, survival, equipment, attack, a step toward the goal, or ending the turn. */
export function decide(state: GameState, kind: BotKind): GameAction {
  const answer = eventChoice(state, kind);
  if (answer) return answer;
  const choice = skillChoice(state);
  if (choice) return choice;
  if (kind !== 'explorer') {
    const care = survivalAction(state) ?? equipAction(state);
    if (care) return care;
  }
  const attack = attackAction(state, kind);
  if (attack) return attack;
  if (state.player.movesLeft > 0) {
    const direction = stepToward(state, goalOf(state, kind));
    if (direction) return { type: 'move', direction };
  }
  // The way is blocked (for example an idle enemy standing in a corridor): even the Explorer fights its way through.
  if (state.player.attacksLeft > 0) {
    const blocker = attackTarget(state, 'fighter');
    if (blocker) return { type: 'attack', targetId: blocker.id };
  }
  return { type: 'endTurn' };
}
