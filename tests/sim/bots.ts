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
import { getRoom, isPassable, roomCenter, tileIndex } from '../../src/world/GameMap';
import { hasLineOfSight } from '../../src/world/LineOfSight';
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

/**
 * Medkit under half health, Oxygen Canister under the oxygen threshold (one item action per turn).
 * Emergency Repair is the fallback heal when no Medkit is carried: it spends the same item action
 * plus energy, so a carried Medkit is used first and energy stays available for weapons and skills.
 */
export function survivalAction(state: GameState): GameAction | null {
  const { stats, itemUsesLeft } = state.player;
  if (itemUsesLeft <= 0) return null;
  if (stats.hp * 100 < stats.maxHp * HEAL_BELOW_PERCENT && has(state, 'medkit')) return { type: 'useItem', item: 'medkit' };
  if (stats.hp * 100 < stats.maxHp * HEAL_BELOW_PERCENT) {
    const repair = state.player.skills.find((skill) => skill.id === 'emergency-repair');
    const cost = repair === undefined ? null : SKILL_DEFS['emergency-repair'].levels[repair.level - 1]?.energy;
    if (cost !== undefined && cost !== null && stats.energy >= cost) return { type: 'useSkill', skill: 'emergency-repair' };
  }
  if (stats.oxygen < OXYGEN_BELOW && has(state, 'oxygen-canister')) return { type: 'useItem', item: 'oxygen-canister' };
  if (
    stats.oxygen < OXYGEN_BELOW &&
    has(state, 'rebreather') &&
    !state.player.effects.some((effect) => effect.kind === 'rebreather')
  ) {
    return { type: 'useItem', item: 'rebreather' };
  }
  // An Energy Cell is spent before the weapon or an offensive skill runs dry, not hoarded to the
  // end of the run. At 10 energy or less the +10 never overflows the 20 maximum.
  const wantsEnergy =
    effectiveStats(state.player).energyCostPerAttack > 0 ||
    state.player.skills.some((skill) => skill.id === 'power-strike' || skill.id === 'pulse-wave');
  if (stats.energy <= 10 && wantsEnergy && has(state, 'energy-cell')) return { type: 'useItem', item: 'energy-cell' };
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
  // A weapon that cannot be powered and cannot be refilled is worse than bare hands. Unequipping
  // costs the turn's attacks, so this is only for a weapon that would otherwise stay unusable.
  const wornWeapon = player.equipment.weapon;
  if (
    wornWeapon !== null &&
    weaponScore(state, wornWeapon) === 0 &&
    weaponScore(state, null) > 0 &&
    !has(state, 'energy-cell') &&
    player.stats.energy + effectiveStats(player).energyRegen < WEAPON_DEFS[wornWeapon].energyCost
  ) {
    return { type: 'unequip', slot: 'weapon' };
  }
  return null;
}

/** The living boss enemy, or null before it spawns and after it falls. */
export function bossEnemy(state: GameState): Enemy | null {
  return state.enemies.find((enemy) => enemy.kind === 'overseer') ?? null;
}

function bossIsActive(state: GameState): boolean {
  return state.boss !== null && !state.boss.dormant && bossEnemy(state) !== null;
}

/**
 * Enemies the bot is willing to hit. The Explorer still leaves idle ordinary enemies alone, but the
 * boss and its summons are its destination and its immediate problem, so it fights those.
 */
function wantsToFight(kind: BotKind, enemy: Enemy): boolean {
  return kind !== 'explorer' || enemy.aiState !== 'idle' || enemy.kind === 'overseer' || enemy.summoned;
}

/**
 * Target priority for a serious player, not a search for a perfect turn:
 * summoned drones first (they also halve boss damage in phase 2), then an active boss, then the
 * nearest other enemy, and only then a dormant boss. A Guardian in its defensive stance is skipped
 * while it has more than 1 HP, because every hit would deal exactly 1; at 1 HP the hit finishes it.
 * While any summon lives, the boss itself is not attacked at all: the bot moves to the summon
 * instead of spending halved hits on the boss.
 */
function targetPriority(state: GameState, enemy: Enemy): number {
  if (enemy.summoned) return 0;
  if (enemy.kind === 'overseer') return bossIsActive(state) ? 1 : 3;
  return 2;
}

/** The enemy in reach that the bot wants to hit first (priority, then nearest, then lowest id). */
export function attackTarget(state: GameState, kind: BotKind): Enemy | null {
  const summonsAlive = state.enemies.some((enemy) => enemy.summoned);
  let best: Enemy | null = null;
  for (const enemy of state.enemies) {
    if (!wantsToFight(kind, enemy) || reachProblem(state, enemy) !== null) continue;
    if (summonsAlive && enemy.kind === 'overseer') continue;
    if (enemy.guard?.active === true && enemy.hp > 1) continue;
    if (best === null) {
      best = enemy;
      continue;
    }
    const priority = targetPriority(state, enemy) - targetPriority(state, best);
    const distance = manhattan(state.player.position, enemy.position) - manhattan(state.player.position, best.position);
    if (priority < 0 || (priority === 0 && (distance < 0 || (distance === 0 && enemy.id < best.id)))) best = enemy;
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
  // A weapon the bot cannot power is not attacked with: the engine would only refuse, and the bot
  // would waste the turn instead of moving or ending it. Skills above pay only their own energy.
  if (player.stats.energy < effectiveStats(player).energyCostPerAttack) return null;
  return { type: 'attack', targetId: target.id };
}

/** Where the bot wants to go now. */
export function goalOf(state: GameState, kind: BotKind): Position {
  const here = state.player.position;
  // An awake boss is dealt with now, not after another lap of the floor: summons first, then it.
  if (bossIsActive(state)) {
    const summons = state.enemies.filter((enemy) => enemy.summoned);
    if (summons.length > 0) {
      return summons.reduce((best, enemy) =>
        manhattan(here, enemy.position) < manhattan(here, best.position) ? enemy : best,
      ).position;
    }
    return bossEnemy(state)!.position;
  }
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
  if (kind === 'fighter') {
    // The Fighter clears the floor first, Guardian included. Once the boss is awake it stops
    // hunting leftovers elsewhere and deals with the summons, then the boss.
    const summons = state.enemies.filter((enemy) => enemy.summoned);
    const ordinary = state.enemies.filter((enemy) => enemy.kind !== 'overseer' && !enemy.summoned);
    const hunted = summons.length > 0 ? summons : bossIsActive(state) ? [] : ordinary;
    if (hunted.length > 0) {
      const reach = distanceField(state.map, here);
      let best = hunted[0]!;
      for (const enemy of hunted) {
        const d = reach[tileIndex(state.map, enemy.position)] ?? -1;
        const b = reach[tileIndex(state.map, best.position)] ?? -1;
        if (d >= 0 && (b < 0 || d < b)) best = enemy;
      }
      return best.position;
    }
  }
  // Phase 4: the exit stays locked until the boss falls, so every bot heads for the boss before
  // the exit. The Explorer's definition is exactly that (plan 13.7); the Looter does it after the
  // items, the Fighter after the floor is clear.
  const boss = bossEnemy(state);
  if (boss !== null) return boss.position;
  if (state.bossEncounter === 'pending') return roomCenter(getRoom(state.map, state.map.bossRoomId));
  return exitTile(state);
}

interface ReachableTile {
  position: Position;
  steps: number;
  /** First step from the player's tile toward this tile; null for the player's own tile. */
  first: Direction | null;
}

/**
 * Every tile the player can stand on within this turn's remaining movement, with the first step
 * toward it. Walls and enemy-occupied tiles block, exactly as movement does. This is the same
 * information a player has on screen; nothing here looks at outcomes or random streams.
 */
function reachableTiles(state: GameState): ReachableTile[] {
  const here = state.player.position;
  const occupied = new Set(state.enemies.map((enemy) => tileIndex(state.map, enemy.position)));
  const seen = new Map<number, ReachableTile>([[tileIndex(state.map, here), { position: here, steps: 0, first: null }]]);
  const queue: ReachableTile[] = [{ position: here, steps: 0, first: null }];
  for (let head = 0; head < queue.length; head++) {
    const current = queue[head]!;
    if (current.steps >= state.player.movesLeft) continue;
    for (const direction of DIRECTIONS) {
      const next = step(current.position, direction);
      const index = tileIndex(state.map, next);
      if (seen.has(index) || occupied.has(index) || !isPassable(state.map, next)) continue;
      const tile: ReachableTile = { position: next, steps: current.steps + 1, first: current.first ?? direction };
      seen.set(index, tile);
      queue.push(tile);
    }
  }
  return [...seen.values()];
}

/** Whether the bot could hit `target` from `position` with a basic attack right now. */
function canAttackFrom(state: GameState, position: Position, target: Enemy | null): boolean {
  if (target === null || state.player.attacksLeft <= 0) return false;
  const effective = effectiveStats(state.player);
  if (state.player.stats.energy < effective.energyCostPerAttack) return false;
  if (manhattan(position, target.position) > effective.range) return false;
  return !effective.needsLineOfSight || hasLineOfSight(state.map, position, target.position);
}

/** The enemy the bot most wants to be able to hit after repositioning: a summon, else the boss. */
function repositionTarget(state: GameState): Enemy | null {
  const summons = state.enemies.filter((enemy) => enemy.summoned);
  if (summons.length > 0) {
    return summons.reduce((best, enemy) =>
      manhattan(state.player.position, enemy.position) < manhattan(state.player.position, best.position) ? enemy : best,
    );
  }
  return bossEnemy(state);
}

/**
 * Boss danger the player can see coming, and the move that gets out of it (plan 9.1):
 * - Phase 1/2: standing on the locked cross with line of sight to the boss. Leaving the cross
 *   takes two steps from its centre; breaking line of sight also works, because the shot needs it.
 * - Phase 3, overload countdown 1: the blast hits at distance 2 or less regardless of walls, and
 *   at distance 3 to 6 with line of sight, so safety is distance 7+ or a wall at distance 3+.
 * - Phase 3, any countdown: a ranged bot does not stand next to the boss and eat the melee hit.
 * Among safe tiles the bot prefers one it can still attack from, then fewer steps, then closer to
 * its target. If no safe tile is reachable this turn it returns null and the bot attacks instead
 * of shuffling inside the danger area.
 */
export function bossDodgeAction(state: GameState): GameAction | null {
  const boss = state.boss;
  const enemy = bossEnemy(state);
  if (boss === null || enemy === null || boss.dormant || state.player.movesLeft <= 0) return null;
  const here = state.player.position;
  const locked =
    boss.telegraph !== null &&
    boss.telegraph.some((tile) => samePosition(tile, here)) &&
    hasLineOfSight(state.map, enemy.position, here);
  const blastNext = boss.phase === 3 && boss.overloadTimer === 1;
  const blastDanger = (pos: Position): boolean => {
    const distance = manhattan(enemy.position, pos);
    return distance <= 2 || (distance <= 6 && hasLineOfSight(state.map, enemy.position, pos));
  };
  const ranged = effectiveStats(state.player).range > 1;
  const meleeDanger = boss.phase === 3 && ranged && manhattan(enemy.position, here) <= 1;
  if (!locked && !(blastNext && blastDanger(here)) && !meleeDanger) return null;

  const safe = (pos: Position): boolean => {
    if (boss.telegraph !== null && boss.telegraph.some((tile) => samePosition(tile, pos)) && hasLineOfSight(state.map, enemy.position, pos)) {
      return false;
    }
    if (blastNext && blastDanger(pos)) return false;
    if (boss.phase === 3 && ranged && manhattan(enemy.position, pos) <= 1) return false;
    return true;
  };
  const target = repositionTarget(state);
  const candidates = reachableTiles(state).filter((tile) => tile.steps > 0 && safe(tile.position));
  candidates.sort((a, b) => {
    const attack = Number(canAttackFrom(state, b.position, target)) - Number(canAttackFrom(state, a.position, target));
    if (attack !== 0) return attack;
    // In phase 3, distance 2 is outside the melee but inside the next blast's inner ring.
    const room = Number(manhattan(enemy.position, b.position) >= 3) - Number(manhattan(enemy.position, a.position) >= 3);
    if (boss.phase === 3 && room !== 0) return room;
    if (a.steps !== b.steps) return a.steps - b.steps;
    const near = manhattan(a.position, target?.position ?? enemy.position) - manhattan(b.position, target?.position ?? enemy.position);
    if (near !== 0) return near;
    return a.position.y - b.position.y || a.position.x - b.position.x;
  });
  const first = candidates[0]?.first;
  return first === undefined || first === null ? null : { type: 'move', direction: first };
}

/**
 * Repositioning around a Guardian in its defensive stance. Adjacent to it, the bot steps back to
 * about its weapon's range instead of spending hits that deal 1 or waiting to be hit. A Fighter
 * whose goal is the Guardian itself stages at distance 2 while the stance is up, then waits there
 * for the stance to end rather than walking into range. Returns null when no move is needed, and
 * also when waiting is the move (the caller then ends the turn).
 */
export function guardianStanceAction(state: GameState, kind: BotKind): GameAction | null {
  const guardian = state.enemies.find((enemy) => enemy.kind === 'guardian' && enemy.guard?.active === true && enemy.hp > 1);
  if (guardian === undefined || state.player.movesLeft <= 0) return null;
  const here = state.player.position;
  const distance = manhattan(here, guardian.position);
  const huntingIt = kind === 'fighter' && !bossIsActive(state) && goalOf(state, kind) === guardian.position;
  if (distance > 1 && !huntingIt) return null;
  const desired = Math.max(2, Math.min(effectiveStats(state.player).range, 4));
  if (huntingIt && distance >= 2 && distance <= desired) return null; // staged: wait out the stance
  const target = repositionTarget(state);
  const candidates = reachableTiles(state).filter(
    (tile) => tile.steps > 0 && manhattan(tile.position, guardian.position) >= 2,
  );
  candidates.sort((a, b) => {
    const fit =
      Math.abs(manhattan(a.position, guardian.position) - desired) -
      Math.abs(manhattan(b.position, guardian.position) - desired);
    if (fit !== 0) return fit;
    const attack = Number(canAttackFrom(state, b.position, target)) - Number(canAttackFrom(state, a.position, target));
    if (attack !== 0) return attack;
    if (a.steps !== b.steps) return a.steps - b.steps;
    return a.position.y - b.position.y || a.position.x - b.position.x;
  });
  const first = candidates[0]?.first;
  return first === undefined || first === null ? null : { type: 'move', direction: first };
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

/**
 * One decision: event answer, skill choice, survival, equipment, getting out of the boss's locked
 * cross or blast, attack, repositioning around a Guardian's stance, a step toward the goal, or
 * ending the turn. Dodging comes before attacking (plan 9.1: leave the cross, then attack), while
 * healing and equipping come first because they spend neither movement nor attacks.
 */
export function decide(state: GameState, kind: BotKind): GameAction {
  const answer = eventChoice(state, kind);
  if (answer) return answer;
  const choice = skillChoice(state);
  if (choice) return choice;
  if (kind !== 'explorer') {
    const care = survivalAction(state) ?? equipAction(state);
    if (care) return care;
  }
  const dodge = bossDodgeAction(state);
  const attackNow = attackAction(state, kind);
  // At the start of the turn, leave the danger area first (plan 9.1). Once the bot has already
  // moved this turn and is in reach, it attacks before finishing the retreat: otherwise a melee
  // bot dodges, walks back next to the boss, and dodges again next turn without ever hitting it.
  // Attacking spends no movement, so the safe tile found above is still reachable afterwards.
  if (dodge && (attackNow === null || state.player.movesLeft >= effectiveStats(state.player).movement)) return dodge;
  // The Explorer runs the shortest path to the boss and only fights back when it must. A chasing
  // Guardian it cannot realistically punch down is run past while a step toward the boss exists;
  // if the Guardian blocks the way, the attack below is the fallback.
  if (kind === 'explorer' && state.player.movesLeft > 0) {
    const target = attackTarget(state, kind);
    if (target?.kind === 'guardian' && target.hp > 1) {
      const goal = goalOf(state, kind);
      const field = distanceField(state.map, goal);
      const hereDistance = field[tileIndex(state.map, state.player.position)] ?? -1;
      const candidates = reachableTiles(state).filter((tile) => {
        const distance = field[tileIndex(state.map, tile.position)] ?? -1;
        return tile.steps > 0 && distance >= 0 && (hereDistance < 0 || distance < hereDistance);
      });
      candidates.sort((a, b) => {
        const distance =
          (field[tileIndex(state.map, a.position)] ?? Infinity) - (field[tileIndex(state.map, b.position)] ?? Infinity);
        return distance || a.steps - b.steps || a.position.y - b.position.y || a.position.x - b.position.x;
      });
      const first = candidates[0]?.first;
      if (first) return { type: 'move', direction: first };
    }
  }
  if (attackNow) return attackNow;
  if (dodge) return dodge;
  if (state.player.movesLeft > 0) {
    const stance = guardianStanceAction(state, kind);
    if (stance) return stance;
    // A Fighter staged at distance 2 from a Guardian in its stance waits there: walking toward
    // its goal would step into range for no gain. Other bots keep to their own goals.
    const guardian = state.enemies.find((enemy) => enemy.kind === 'guardian' && enemy.guard?.active === true && enemy.hp > 1);
    const staged =
      kind === 'fighter' &&
      guardian !== undefined &&
      !bossIsActive(state) &&
      goalOf(state, kind) === guardian.position &&
      manhattan(state.player.position, guardian.position) >= 2 &&
      manhattan(state.player.position, guardian.position) <= Math.max(2, Math.min(effectiveStats(state.player).range, 4));
    if (!staged) {
      const direction = stepToward(state, goalOf(state, kind));
      if (direction) return { type: 'move', direction };
    }
  }
  // The way is blocked (for example an idle enemy standing in a corridor): even the Explorer fights its way through.
  if (state.player.attacksLeft > 0) {
    const blocker = attackTarget(state, 'fighter');
    if (blocker) return { type: 'attack', targetId: blocker.id };
  }
  return { type: 'endTurn' };
}
