import { BOSS_ENCOUNTERS, LOST_REASONS, type GameState, type GameStatus } from '../core/GameState';
import { ENEMY_KINDS, SEARCH_TURNS, SENSE_MODES, SPECIAL_ENEMY_KINDS, type SenseMode } from '../data/enemies';
import { isEventKind } from '../data/events';
import { EFFECT_KINDS, isConsumableId, isItemId } from '../data/items';
import { MAX_SKILL_LEVEL, isSkillId } from '../data/skills';
import { ARMOR_IDS, CHIP_IDS, WEAPON_IDS } from '../data/weapons';
import { ENEMY_AI_STATES, GUARD_CYCLE, type EnemyAiState } from '../entities/Enemy';
import { ATTACKS_PER_TURN, type PlayerStats } from '../entities/Player';
import type { RoomType, Tile } from '../world/GameMap';

/**
 * Inclusive bounds a saved enemy's numbers must stay within. Deliberately wide
 * so later balancing never makes old saves look corrupt; shared with the tests.
 */
export const ENEMY_LIMITS = {
  maxHp: { min: 1, max: 9999 },
  attack: { min: 0, max: 999 },
  defense: { min: 0, max: 999 },
  speed: { min: 1, max: 20 },
  range: { min: 1, max: 20 },
  senseRange: { min: 1, max: 200 },
  cooldown: { min: 0, max: 50 },
} as const;

/**
 * The boss stands still and has no ordinary reach, so only for it the lower
 * bound of speed and range is 0; every other kind keeps `ENEMY_LIMITS`.
 */
const OVERSEER_MOTION_LIMITS = {
  speed: { min: 0, max: ENEMY_LIMITS.speed.max },
  range: { min: 0, max: ENEMY_LIMITS.range.max },
} as const;

/** Wide, stable limits for the Phase 4 boss fields; only ever widen them. */
export const BOSS_LIMITS = {
  phase: { min: 1, max: 3 },
  telegraphTiles: { min: 1, max: 5 },
  timer: { min: 0, max: 99 },
  /** Summoned enemies alive at once. */
  summoned: 2,
} as const;

/**
 * Highest enemy id a save may hold. `nextEnemyId` may be one above it. Keeps
 * ids far inside the safe-integer range, so `nextEnemyId + 1` can never
 * collapse into the same number and hand out a duplicate id.
 */
export const MAX_ENEMY_ID = 1_000_000;

/**
 * Structural validation of a deserialized GameState. Returns the first
 * problem found, or null when the value is a usable state.
 */

type Obj = Record<string, unknown>;

const TILES: readonly Tile[] = ['wall', 'floor', 'exit'];
const ROOM_TYPES: readonly RoomType[] = ['start', 'exit', 'enemy', 'supply', 'event', 'boss', 'empty'];
const STATUSES: readonly GameStatus[] = ['playing', 'won', 'lost'];
const STAT_KEYS: readonly (keyof PlayerStats)[] = [
  'hp',
  'maxHp',
  'oxygen',
  'maxOxygen',
  'energy',
  'maxEnergy',
  'attack',
  'defense',
  'movement',
  'level',
  'experience',
];

function isObj(value: unknown): value is Obj {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isInt(value: unknown, min = -Infinity): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min;
}

function validateMap(map: unknown): string | null {
  if (!isObj(map)) return 'map is not an object';
  const { width, height, tiles, rooms, floor, startRoomId, exitRoomId, bossRoomId } = map;
  if (!isInt(width, 1) || !isInt(height, 1)) return 'map size is invalid';
  if (!isInt(floor, 1)) return 'map.floor is invalid';
  if (!Array.isArray(tiles) || tiles.length !== width * height) return 'map.tiles length mismatch';
  if (!tiles.every((t) => TILES.includes(t as Tile))) return 'map.tiles has an unknown tile';
  if (!Array.isArray(rooms) || rooms.length === 0) return 'map.rooms is empty';
  for (const room of rooms) {
    if (!isObj(room)) return 'room is not an object';
    if (![room.id, room.x, room.y].every((v) => isInt(v, 0)) || !isInt(room.w, 1) || !isInt(room.h, 1)) {
      return 'room geometry is invalid';
    }
    if (!ROOM_TYPES.includes(room.type as RoomType)) return 'room type is unknown';
  }
  const ids = new Set(rooms.map((room) => (room as Obj).id));
  if (![startRoomId, exitRoomId, bossRoomId].every((id) => ids.has(id))) return 'map role room ids are missing';
  return null;
}

function isIntIn(value: unknown, range: { min: number; max: number }): value is number {
  return isInt(value, range.min) && value <= range.max;
}

function inList(list: readonly string[], value: unknown): boolean {
  return typeof value === 'string' && list.includes(value);
}

/**
 * Wide, stable limits for the Phase 3 player fields. They never refer to the
 * balance tables, so retuning the game cannot turn an old save into a corrupt
 * one. Only ever widen them; narrowing needs a new save version and migration.
 */
export const PLAYER_LIMITS = {
  maxHp: { min: 1, max: 9999 },
  maxOxygen: { min: 1, max: 999 },
  maxEnergy: { min: 1, max: 999 },
  level: { min: 1, max: 99 },
  experience: { min: 0, max: 1_000_000 },
  skillPicks: { min: 0, max: 99 },
  skillLevel: { min: 1, max: MAX_SKILL_LEVEL },
  inventorySlots: 8,
  stackCount: { min: 1, max: 9 },
  effectTurns: { min: 1, max: 99 },
  /** Attacks per turn when a weapon is equipped; without one the cap is `ATTACKS_PER_TURN`. */
  attacksLeftWithWeapon: 9,
} as const;

/** Highest ground item id a save may hold; `nextItemId` may be one above it. */
export const MAX_ITEM_ID = 1_000_000;

function validateStats(stats: Obj): string | null {
  for (const key of STAT_KEYS) {
    if (typeof stats[key] !== 'number' || !Number.isFinite(stats[key])) return `player.stats.${key} is invalid`;
  }
  const maxes: Array<[string, string, { min: number; max: number }]> = [
    ['maxHp', 'hp', PLAYER_LIMITS.maxHp],
    ['maxOxygen', 'oxygen', PLAYER_LIMITS.maxOxygen],
    ['maxEnergy', 'energy', PLAYER_LIMITS.maxEnergy],
  ];
  for (const [maxKey, key, limits] of maxes) {
    if (!isIntIn(stats[maxKey], limits)) return `player.stats.${maxKey} is invalid`;
    if (!isInt(stats[key], 0) || stats[key] > (stats[maxKey] as number)) return `player.stats.${key} is invalid`;
  }
  if (!isIntIn(stats.level, PLAYER_LIMITS.level)) return 'player.stats.level is invalid';
  if (!isIntIn(stats.experience, PLAYER_LIMITS.experience)) return 'player.stats.experience is invalid';
  return null;
}

function validateEquipment(equipment: unknown): string | null {
  if (!isObj(equipment)) return 'player.equipment is not an object';
  const slots: Array<[string, readonly string[]]> = [
    ['weapon', WEAPON_IDS],
    ['armor', ARMOR_IDS],
    ['chip', CHIP_IDS],
  ];
  for (const [slot, ids] of slots) {
    const id = equipment[slot];
    if (id !== null && !inList(ids, id)) return `player.equipment.${slot} is invalid`;
  }
  return null;
}

function validateInventory(inventory: unknown): string | null {
  if (!Array.isArray(inventory) || inventory.length > PLAYER_LIMITS.inventorySlots) return 'player.inventory is invalid';
  const stacked = new Set<unknown>();
  for (const slot of inventory) {
    if (!isObj(slot) || !isItemId(slot.item)) return 'inventory slot item is invalid';
    if (!isIntIn(slot.count, PLAYER_LIMITS.stackCount)) return 'inventory slot count is invalid';
    if (!isConsumableId(slot.item)) {
      if (slot.count !== 1) return 'inventory equipment count must be 1';
    } else {
      if (stacked.has(slot.item)) return 'inventory has the same consumable in two slots';
      stacked.add(slot.item);
    }
  }
  return null;
}

function validateSkills(player: Obj, status: unknown): string | null {
  const { skills, skillPicks, skillOffer } = player;
  if (!Array.isArray(skills)) return 'player.skills is invalid';
  const levels = new Map<string, number>();
  for (const skill of skills) {
    if (!isObj(skill) || !isSkillId(skill.id)) return 'player skill id is invalid';
    if (levels.has(skill.id)) return 'player skill is listed twice';
    if (!isIntIn(skill.level, PLAYER_LIMITS.skillLevel)) return 'player skill level is invalid';
    levels.set(skill.id, skill.level);
  }
  if (!isIntIn(skillPicks, PLAYER_LIMITS.skillPicks)) return 'player.skillPicks is invalid';
  if (skillOffer === null) return null;
  if (!Array.isArray(skillOffer) || skillOffer.length < 1 || skillOffer.length > 3) return 'player.skillOffer is invalid';
  const offered = new Set<unknown>();
  for (const id of skillOffer) {
    if (!isSkillId(id) || offered.has(id)) return 'player.skillOffer is invalid';
    offered.add(id);
    if ((levels.get(id) ?? 0) >= MAX_SKILL_LEVEL) return 'player.skillOffer offers a maxed skill';
  }
  if ((skillPicks as number) < 1) return 'player.skillOffer needs a pending skill pick';
  if (status !== 'playing') return 'player.skillOffer is only possible while playing';
  return null;
}

function validateEffects(effects: unknown): string | null {
  if (!Array.isArray(effects)) return 'player.effects is invalid';
  const kinds = new Set<unknown>();
  for (const effect of effects) {
    if (!isObj(effect) || !inList(EFFECT_KINDS, effect.kind)) return 'player effect kind is invalid';
    if (!isIntIn(effect.turnsLeft, PLAYER_LIMITS.effectTurns)) return 'player effect turnsLeft is invalid';
    if (kinds.has(effect.kind)) return 'player effect is listed twice';
    kinds.add(effect.kind);
  }
  return null;
}

function validatePlayer(player: unknown, map: Obj, status: unknown): string | null {
  if (!isObj(player)) return 'player is not an object';
  const { position, stats, movesLeft, attacksLeft } = player;
  if (!isObj(position) || !isInt(position.x, 0) || !isInt(position.y, 0)) return 'player.position is invalid';
  const width = map.width as number;
  const height = map.height as number;
  if (position.x >= width || position.y >= height) return 'player is out of bounds';
  if ((map.tiles as Tile[])[position.y * width + position.x] === 'wall') return 'player is inside a wall';
  if (!isObj(stats)) return 'player.stats is not an object';
  const statsError = validateStats(stats);
  if (statsError) return statsError;
  if (!isInt(movesLeft, 0)) return 'player.movesLeft is invalid';

  const equipmentError = validateEquipment(player.equipment);
  if (equipmentError) return equipmentError;
  const hasWeapon = (player.equipment as Obj).weapon !== null;
  const attackCap = hasWeapon ? PLAYER_LIMITS.attacksLeftWithWeapon : ATTACKS_PER_TURN;
  if (!isInt(attacksLeft, 0) || attacksLeft > attackCap) return 'player.attacksLeft is invalid';

  const inventoryError = validateInventory(player.inventory);
  if (inventoryError) return inventoryError;
  const skillsError = validateSkills(player, status);
  if (skillsError) return skillsError;
  const effectsError = validateEffects(player.effects);
  if (effectsError) return effectsError;
  if (player.itemUsesLeft !== 0 && player.itemUsesLeft !== 1) return 'player.itemUsesLeft is invalid';
  return null;
}

/** A tile index when `pos` is a whole-number position inside the map, else -1. */
function tileOf(pos: unknown, map: Obj): number {
  if (!isObj(pos) || !isInt(pos.x, 0) || !isInt(pos.y, 0)) return -1;
  const width = map.width as number;
  const height = map.height as number;
  if (pos.x >= width || pos.y >= height) return -1;
  return pos.y * width + pos.x;
}

/** The Guardian's stance: present (as a key) on the Guardian only, `active` only right after a stance. */
function validateGuard(enemy: Obj): string | null {
  const hasKey = 'guard' in enemy;
  if (enemy.kind !== 'guardian') return hasKey ? 'only the guardian has a guard stance' : null;
  const { guard } = enemy;
  if (!hasKey || !isObj(guard)) return 'guardian guard stance is missing';
  if (!isIntIn(guard.actions, { min: 0, max: GUARD_CYCLE - 1 })) return 'guardian guard actions is invalid';
  if (typeof guard.active !== 'boolean') return 'guardian guard active is invalid';
  if (guard.active && guard.actions !== 0) return 'guardian guard is active but has counted actions';
  return null;
}

function validateEnemy(enemy: unknown, map: Obj, occupied: Set<number>): string | null {
  if (!isObj(enemy)) return 'enemy is not an object';
  const tiles = map.tiles as Tile[];
  const at = tileOf(enemy.position, map);
  if (at < 0) return 'enemy position is invalid';
  if (tiles[at] === 'wall') return 'enemy is inside a wall';
  if (tiles[at] === 'exit') return 'enemy is on the exit tile';
  if (occupied.has(at)) return 'enemy overlaps another unit';
  occupied.add(at);

  if (!inList(ENEMY_KINDS, enemy.kind) && !inList(SPECIAL_ENEMY_KINDS, enemy.kind)) return 'enemy kind is unknown';
  if (!ENEMY_AI_STATES.includes(enemy.aiState as EnemyAiState)) return 'enemy aiState is unknown';
  if (!SENSE_MODES.includes(enemy.senseMode as SenseMode)) return 'enemy senseMode is unknown';

  if (!isIntIn(enemy.maxHp, ENEMY_LIMITS.maxHp)) return 'enemy maxHp is invalid';
  if (!isInt(enemy.hp, 1) || enemy.hp > enemy.maxHp) return 'enemy hp is invalid';
  if (!isIntIn(enemy.attack, ENEMY_LIMITS.attack)) return 'enemy attack is invalid';
  if (!isIntIn(enemy.defense, ENEMY_LIMITS.defense)) return 'enemy defense is invalid';
  const motion = enemy.kind === 'overseer' ? OVERSEER_MOTION_LIMITS : ENEMY_LIMITS;
  if (!isIntIn(enemy.speed, motion.speed)) return 'enemy speed is invalid';
  if (!isIntIn(enemy.range, motion.range)) return 'enemy range is invalid';
  if (!isIntIn(enemy.senseRange, ENEMY_LIMITS.senseRange)) return 'enemy senseRange is invalid';
  if (!isIntIn(enemy.cooldown, ENEMY_LIMITS.cooldown)) return 'enemy cooldown is invalid';
  if (!isInt(enemy.cooldownLeft, 0) || enemy.cooldownLeft > enemy.cooldown) return 'enemy cooldownLeft is invalid';
  if (!isIntIn(enemy.searchTurnsLeft, { min: 0, max: SEARCH_TURNS })) return 'enemy searchTurnsLeft is invalid';
  if (typeof enemy.summoned !== 'boolean') return 'enemy summoned is invalid';
  if (enemy.summoned && enemy.kind !== 'drone') return 'only a drone can be summoned';
  const guardError = validateGuard(enemy);
  if (guardError) return guardError;

  // An enemy that is chasing or searching must remember where to go; the AI reads this every phase.
  if (enemy.lastSeen === null) {
    if (enemy.aiState !== 'idle') return 'enemy is not idle but has no lastSeen';
  } else {
    const seen = tileOf(enemy.lastSeen, map);
    if (seen < 0 || tiles[seen] === 'wall') return 'enemy lastSeen is invalid';
  }
  return null;
}

function validateEnemies(state: Obj, map: Obj): string | null {
  const { enemies, nextEnemyId } = state;
  if (!Array.isArray(enemies)) return 'enemies is missing';
  const player = state.player as Obj;
  const occupied = new Set<number>([tileOf(player.position, map)]);
  let lastId = 0;
  for (const enemy of enemies) {
    const error = validateEnemy(enemy, map, occupied);
    if (error) return error;
    const id = (enemy as Obj).id;
    if (!isIntIn(id, { min: 1, max: MAX_ENEMY_ID }) || id <= lastId) return 'enemy ids must be unique and in ascending order';
    lastId = id;
  }
  if (!isIntIn(nextEnemyId, { min: 1, max: MAX_ENEMY_ID + 1 }) || nextEnemyId <= lastId) return 'nextEnemyId is invalid';
  return null;
}

function validateGroundItems(state: Obj, map: Obj): string | null {
  const { groundItems, nextItemId } = state;
  if (!Array.isArray(groundItems)) return 'groundItems is missing';
  const tiles = map.tiles as Tile[];
  let lastId = 0;
  for (const item of groundItems) {
    if (!isObj(item)) return 'ground item is not an object';
    if (!isIntIn(item.id, { min: 1, max: MAX_ITEM_ID }) || item.id <= lastId) {
      return 'ground item ids must be unique and in ascending order';
    }
    lastId = item.id;
    if (!isItemId(item.item)) return 'ground item kind is unknown';
    const at = tileOf(item.position, map);
    if (at < 0) return 'ground item position is invalid';
    if (tiles[at] === 'wall') return 'ground item is inside a wall';
    if (tiles[at] === 'exit') return 'ground item is on the exit tile';
  }
  if (!isIntIn(nextItemId, { min: 1, max: MAX_ITEM_ID + 1 }) || nextItemId <= lastId) return 'nextItemId is invalid';
  return null;
}

/** Events sit in distinct event rooms; the pending one is an unresolved event, never alongside a skill offer. */
function validateEvents(state: Obj, map: Obj): string | null {
  const { events, pendingEvent } = state;
  if (!Array.isArray(events)) return 'events is missing';
  const rooms = map.rooms as Obj[];
  const seen = new Set<unknown>();
  for (const event of events) {
    if (!isObj(event)) return 'event is not an object';
    const room = rooms.find((candidate) => candidate.id === event.roomId);
    if (room === undefined || room.type !== 'event') return 'event room is not an event room';
    if (seen.has(event.roomId)) return 'event room has two events';
    seen.add(event.roomId);
    if (!isEventKind(event.kind)) return 'event kind is unknown';
    if (typeof event.resolved !== 'boolean') return 'event resolved is invalid';
  }
  if (pendingEvent === null) return null;
  if (!isObj(pendingEvent)) return 'pendingEvent is invalid';
  const match = (events as Obj[]).find((event) => event.roomId === pendingEvent.roomId);
  if (match === undefined || match.kind !== pendingEvent.kind || match.resolved !== false) {
    return 'pendingEvent has no unresolved event';
  }
  if (state.status !== 'playing') return 'pendingEvent is only possible while playing';
  if ((state.player as Obj).skillOffer !== null) return 'pendingEvent and skillOffer cannot both be pending';
  return null;
}

/**
 * The boss fight: one `overseer` at most, on the map exactly while 'spawned'
 * and then described by `boss`; summoned drones only during the fight. One-way
 * link to `floorBossDefeated`: 'defeated' needs true and 'spawned' needs false,
 * 'none' and 'pending' allow either (tests set the flag by hand without a boss).
 */
function validateBoss(state: Obj, map: Obj): string | null {
  const { boss, bossEncounter, floorBossDefeated } = state;
  if (!inList(BOSS_ENCOUNTERS, bossEncounter)) return 'bossEncounter is unknown';
  if (bossEncounter === 'defeated' && floorBossDefeated !== true) return 'a defeated boss needs floorBossDefeated';
  if (bossEncounter === 'spawned' && floorBossDefeated !== false) return 'a spawned boss cannot be defeated already';
  const enemies = state.enemies as Obj[];
  const overseers = enemies.filter((enemy) => enemy.kind === 'overseer');
  if (overseers.length > 1) return 'more than one overseer';
  const summoned = enemies.filter((enemy) => enemy.summoned === true).length;
  if (summoned > BOSS_LIMITS.summoned) return 'too many summoned enemies';
  if (summoned > 0 && bossEncounter !== 'spawned') return 'summoned enemies need a spawned boss';
  if (bossEncounter !== 'spawned') {
    if (overseers.length > 0) return 'an overseer needs a spawned boss';
    if (boss !== null) return 'boss must be null unless spawned';
    return null;
  }
  if (!isObj(boss)) return 'a spawned boss needs boss state';
  if (overseers.length !== 1 || overseers[0]!.id !== boss.enemyId) return 'boss.enemyId does not match the overseer';
  if (!isIntIn(boss.phase, BOSS_LIMITS.phase)) return 'boss.phase is invalid';
  if (!isIntIn(boss.summonTimer, BOSS_LIMITS.timer)) return 'boss.summonTimer is invalid';
  if (!isIntIn(boss.overloadTimer, BOSS_LIMITS.timer)) return 'boss.overloadTimer is invalid';
  if (typeof boss.dormant !== 'boolean') return 'boss.dormant is invalid';
  if (boss.telegraph !== null) {
    const { telegraph } = boss;
    const { min, max } = BOSS_LIMITS.telegraphTiles;
    if (!Array.isArray(telegraph) || telegraph.length < min || telegraph.length > max) return 'boss.telegraph is invalid';
    const tiles = map.tiles as Tile[];
    const locked = new Set<number>();
    for (const tile of telegraph) {
      const at = tileOf(tile, map);
      if (at < 0 || tiles[at] === 'wall') return 'boss.telegraph is invalid';
      if (locked.has(at)) return 'boss.telegraph repeats a tile';
      locked.add(at);
    }
  }
  return null;
}

/** `lostReason` is set exactly when the run is lost, and a player at 0 HP means a lost run. */
function validateLoss(state: Obj): string | null {
  const { status, lostReason } = state;
  if (lostReason !== null && !inList(LOST_REASONS, lostReason)) return 'lostReason is unknown';
  if ((status === 'lost') !== (lostReason !== null)) return 'lostReason must be set exactly when the run is lost';
  const stats = (state.player as Obj).stats as Obj;
  if (stats.hp === 0 && status !== 'lost') return 'player has 0 HP but the run is not lost';
  return null;
}

export function validateGameState(value: unknown): string | null {
  if (!isObj(value)) return 'state is not an object';
  if (typeof value.seed !== 'string') return 'seed is missing';
  if (!isInt(value.floor, 1) || !isInt(value.maxFloors, 1) || value.floor > value.maxFloors) return 'floor is invalid';
  if (!isInt(value.turn, 1)) return 'turn is invalid';
  if (!STATUSES.includes(value.status as GameStatus)) return 'status is unknown';
  if (typeof value.floorBossDefeated !== 'boolean') return 'floorBossDefeated is missing';
  if (!isInt(value.rngState, 0) || value.rngState > 0xffffffff) return 'rngState is invalid';
  if (!Array.isArray(value.log)) return 'log is missing';
  const badEntry = value.log.some((entry) => !isObj(entry) || !isInt(entry.turn, 1) || typeof entry.message !== 'string');
  if (badEntry) return 'log has an invalid entry';
  const mapError = validateMap(value.map);
  if (mapError) return mapError;
  const playerError = validatePlayer(value.player, value.map as Obj, value.status);
  if (playerError) return playerError;
  const lossError = validateLoss(value);
  if (lossError) return lossError;
  const enemyError = validateEnemies(value, value.map as Obj);
  if (enemyError) return enemyError;
  const groundError = validateGroundItems(value, value.map as Obj);
  if (groundError) return groundError;
  const eventError = validateEvents(value, value.map as Obj);
  if (eventError) return eventError;
  return validateBoss(value, value.map as Obj);
}

/** Narrowing wrapper for callers that already handle the error string. */
export function isGameState(value: unknown): value is GameState {
  return validateGameState(value) === null;
}
