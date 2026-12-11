import { EVENT_DEFS, type EventOption } from '../data/events';
import type { EquipSlot, ItemId } from '../data/items';
import type { SkillId } from '../data/skills';
import { ITEM_USES_PER_TURN, createPlayer } from '../entities/Player';
import { equip, unequip, useItem } from '../systems/EquipmentSystem';
import { chooseEvent } from '../systems/EventSystem';
import { survivalTick } from '../systems/OxygenSystem';
import { pickUpAt } from '../systems/PickupSystem';
import { chooseSkill, useSkill } from '../systems/SkillSystem';
import { effectiveStats } from '../systems/StatsSystem';
import { getRoom, getTile, isPassable, roomAt, roomCenter } from '../world/GameMap';
import { spawnEnemies } from '../world/EnemySpawner';
import { placeEvents } from '../world/EventSpawner';
import { addFloorBoss, maybeSpawnDeferredBoss } from '../world/BossSpawner';
import { addFloorGuardian } from '../world/GuardianSpawner';
import { spawnLoot } from '../world/LootSpawner';
import { generateMap } from '../world/MapGenerator';
import { playerAttack, runEnemyPhase } from '../combat/CombatEngine';
import { samePosition, step, type Direction } from './geometry';
import { appendLog, type GameState } from './GameState';
import { RandomGenerator } from './RandomGenerator';

/** Phase 1 ships a single floor; the generator already accepts more. */
export const DEFAULT_MAX_FLOORS = 1;

/** Seed of the run-wide RNG stream (combat, loot, events). Map layout uses its own per-floor seed. */
export function runSeed(seed: string): string {
  return `${seed}:run`;
}

export type GameAction =
  | { type: 'move'; direction: Direction }
  | { type: 'attack'; targetId: number }
  | { type: 'useItem'; item: ItemId }
  | { type: 'equip'; item: ItemId }
  | { type: 'unequip'; slot: EquipSlot }
  | { type: 'useSkill'; skill: SkillId; targetId?: number }
  | { type: 'chooseSkill'; skill: SkillId }
  | { type: 'chooseEvent'; option: EventOption }
  | { type: 'endTurn' };

export function createNewGame(seed: string, maxFloors: number = DEFAULT_MAX_FLOORS): GameState {
  const map = generateMap(seed, { floor: 1 });
  const state: GameState = {
    seed,
    floor: 1,
    maxFloors,
    map,
    player: createPlayer(roomCenter(getRoom(map, map.startRoomId))),
    enemies: [],
    nextEnemyId: 1,
    groundItems: [],
    nextItemId: 1,
    turn: 1,
    status: 'playing',
    lostReason: null,
    floorBossDefeated: false,
    events: [],
    pendingEvent: null,
    boss: null,
    bossEncounter: 'none',
    rngState: new RandomGenerator(runSeed(seed)).getState(),
    log: [],
  };
  return { ...state, log: appendLog(state, `第 1 層：已進入太空站。Seed ${seed}`) };
}

/**
 * A real run: `createNewGame` plus the first floor's enemies. Adds no log line,
 * so clearing `enemies` and resetting `nextEnemyId` gives exactly `createNewGame(seed)`.
 * (`createNewGame` itself stays an enemy-free floor; saves migrated from v1 are the same.)
 */
export function startRun(seed: string, maxFloors: number = DEFAULT_MAX_FLOORS): GameState {
  const base = createNewGame(seed, maxFloors);
  const { enemies, nextEnemyId } = spawnEnemies(seed, base.floor, base.map, base.player.position);
  const { items: groundItems, nextItemId } = spawnLoot(seed, base.floor, base.map);
  // Events too have their own stream; createNewGame stays a floor without them.
  const events = placeEvents(seed, base.floor, base.map);
  // The Guardian comes after the ordinary enemies; createNewGame stays a floor without one.
  // The Boss comes last (docs/PHASE4_PLAN.md 4.1): dormant in the boss room's centre.
  return addFloorBoss(addFloorGuardian({ ...base, enemies, nextEnemyId, groundItems, nextItemId, events }));
}

/** Pure reducer: never mutates `state`, returns the next state. */
export function applyAction(state: GameState, action: GameAction): GameState {
  if (state.status !== 'playing') return state;
  // A pending event comes before anything else (it and a skill offer never coexist; see EventSystem).
  if (state.pendingEvent !== null && action.type !== 'chooseEvent') {
    return { ...state, log: appendLog(state, '請先處理事件。') };
  }
  // A pending skill choice comes first: nothing else is allowed until the player has chosen.
  if (state.player.skillOffer !== null && action.type !== 'chooseSkill') {
    return { ...state, log: appendLog(state, '請先選擇技能。') };
  }
  switch (action.type) {
    case 'move':
      return movePlayer(state, action.direction);
    case 'attack':
      return playerAttack(state, action.targetId);
    case 'useItem':
      return useItem(state, action.item);
    case 'equip':
      return equip(state, action.item);
    case 'unequip':
      return unequip(state, action.slot);
    case 'useSkill':
      return useSkill(state, action.skill, action.targetId);
    case 'chooseSkill':
      return chooseSkill(state, action.skill);
    case 'chooseEvent':
      return chooseEvent(state, action.option);
    case 'endTurn':
      return endTurn(state);
  }
}

function movePlayer(state: GameState, direction: Direction): GameState {
  const { player } = state;
  if (player.movesLeft <= 0) {
    return { ...state, log: appendLog(state, '本回合移動力已用完，請結束回合。') };
  }
  const target = step(player.position, direction);
  if (!isPassable(state.map, target)) {
    return state;
  }
  // An enemy blocks the tile like a wall does: no movement is spent, only a hint is logged.
  if (state.enemies.some((enemy) => samePosition(enemy.position, target))) {
    return { ...state, log: appendLog(state, '前方有敵人。') };
  }
  const arrived: GameState = {
    ...state,
    player: { ...player, position: target, movesLeft: player.movesLeft - 1 },
  };
  const moved = triggerEvent(pickUpAt(arrived));
  return getTile(state.map, target) === 'exit' ? reachExit(moved) : moved;
}

/** Stepping into an event room whose event is still unresolved opens it; the moves left are kept. */
function triggerEvent(state: GameState): GameState {
  const room = roomAt(state.map, state.player.position);
  if (room === undefined || room.type !== 'event') return state;
  const event = state.events.find((candidate) => candidate.roomId === room.id && !candidate.resolved);
  if (event === undefined) return state;
  const next: GameState = { ...state, pendingEvent: { roomId: event.roomId, kind: event.kind } };
  return { ...next, log: appendLog(next, `發現事件：${EVENT_DEFS[event.kind].title}。`) };
}

function reachExit(state: GameState): GameState {
  if (!state.floorBossDefeated) {
    return { ...state, log: appendLog(state, '出口已鎖定：先擊敗本層 Boss。') };
  }
  if (state.floor >= state.maxFloors) {
    return { ...state, status: 'won', log: appendLog(state, '抵達逃生核心，成功脫離太空站！') };
  }
  return enterFloor(state, state.floor + 1);
}

function enterFloor(state: GameState, floor: number): GameState {
  const map = generateMap(state.seed, { floor });
  const start = roomCenter(getRoom(map, map.startRoomId));
  // Enemies belong to a floor: the new floor gets its own, numbered from 1,
  // decided by the seed and the floor number alone (not by how the run went).
  const { enemies, nextEnemyId } = spawnEnemies(state.seed, floor, map, start);
  // Items belong to a floor too: the new floor's supply rooms are filled, the old floor's items stay behind.
  const { items: groundItems, nextItemId } = spawnLoot(state.seed, floor, map);
  const events = placeEvents(state.seed, floor, map);
  const effective = effectiveStats(state.player);
  const next: GameState = {
    ...state,
    floor,
    map,
    floorBossDefeated: false,
    events,
    pendingEvent: null,
    boss: null,
    bossEncounter: 'none',
    enemies,
    nextEnemyId,
    groundItems,
    nextItemId,
    player: {
      ...state.player,
      position: start,
      movesLeft: effective.movement,
      attacksLeft: effective.attacksPerTurn,
    },
  };
  return addFloorGuardian({ ...next, log: appendLog(next, `進入第 ${floor} 層。`) });
}

/**
 * Ends the player's turn: the enemies act, and if the player is still standing
 * the next turn begins (movement and attacks restored). A player who goes down
 * ends the game on the current turn. A player already standing on the exit when
 * it unlocks leaves at the end of the turn, so they never have to step off and back on.
 */
function endTurn(state: GameState): GameState {
  const afterEnemies = runEnemyPhase(state);
  if (afterEnemies.status !== 'playing') return afterEnemies;
  // Survival upkeep (oxygen, suffocation, energy, effects); suffocation can end the run on this turn.
  const upkept = survivalTick(afterEnemies);
  if (upkept.status !== 'playing') return upkept;
  // A v3 save's deferred boss appears now (after survival, before the turn
  // advances), when the player stands in the boss room (docs/PHASE4_PLAN.md 4.1).
  const spawned = maybeSpawnDeferredBoss(upkept);
  const effective = effectiveStats(spawned.player);
  const next: GameState = {
    ...spawned,
    turn: spawned.turn + 1,
    player: {
      ...spawned.player,
      movesLeft: effective.movement,
      attacksLeft: effective.attacksPerTurn,
      itemUsesLeft: ITEM_USES_PER_TURN,
    },
  };
  const onExit = getTile(spawned.map, spawned.player.position) === 'exit';
  return onExit && spawned.floorBossDefeated ? reachExit(next) : next;
}
