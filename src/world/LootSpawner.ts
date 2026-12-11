import type { GroundItem } from '../core/GameState';
import type { Position } from '../core/geometry';
import { RandomGenerator } from '../core/RandomGenerator';
import { DROP_CHANCE_PERCENT, DROP_WEIGHTS, LOOT_WEIGHTS, SUPPLY_ITEMS_MAX, SUPPLY_ITEMS_MIN } from '../data/balance';
import type { ConsumableId, ItemId } from '../data/items';
import { ARMOR_IDS, CHIP_IDS, WEAPON_IDS, type ArmorId, type ChipId } from '../data/weapons';
import { getTile, type GameMap, type Room } from './GameMap';

/**
 * Seed of the stream that fills a floor's supply rooms. Separate from the map,
 * enemy and run streams: placing items never disturbs any of them.
 */
export function lootSeed(seed: string, floor: number): string {
  return `${seed}:loot:${floor}`;
}

/**
 * Seed of the stream that decides what one defeated enemy drops. It depends
 * only on the run seed, the floor and the enemy's id, so the result is the
 * same whenever and however the enemy is defeated, and the run's own random
 * numbers (`rngState`) are never used.
 */
export function dropSeed(seed: string, floor: number, enemyId: number): string {
  return `${seed}:drop:${floor}:${enemyId}`;
}

/** What a defeated Elite Guardian may drop: every armor and every chip, equally likely (user decision, 2026-12-07). */
export const GUARDIAN_DROPS: readonly (ArmorId | ChipId)[] = [...ARMOR_IDS, ...CHIP_IDS];

/** The Elite Guardian always drops one armor or chip, from the same per-enemy stream as an ordinary drop. */
export function rollGuardianDrop(seed: string, floor: number, enemyId: number): ArmorId | ChipId {
  const rng = new RandomGenerator(dropSeed(seed, floor, enemyId));
  return GUARDIAN_DROPS[rng.int(0, GUARDIAN_DROPS.length - 1)]!;
}

export interface LootResult {
  /** Ascending ids starting at 1. */
  items: GroundItem[];
  nextItemId: number;
}

type LootCategory = keyof typeof LOOT_WEIGHTS;

const EQUIPMENT_BY_CATEGORY: Readonly<Record<'weapon' | 'armor' | 'chip', readonly ItemId[]>> = {
  weapon: WEAPON_IDS,
  armor: ARMOR_IDS,
  chip: CHIP_IDS,
};

function pickWeighted<K extends string>(rng: RandomGenerator, weights: Readonly<Record<K, number>>): K {
  const keys = Object.keys(weights) as K[];
  const total = keys.reduce((sum, key) => sum + weights[key], 0);
  let roll = rng.int(1, total);
  for (const key of keys) {
    roll -= weights[key];
    if (roll <= 0) return key;
  }
  return keys[keys.length - 1] as K;
}

function pickWeapon(rng: RandomGenerator): ItemId {
  return WEAPON_IDS[rng.int(0, WEAPON_IDS.length - 1)] as ItemId;
}

function pickLoot(rng: RandomGenerator): ItemId {
  const category: LootCategory = pickWeighted(rng, LOOT_WEIGHTS);
  if (category === 'weapon' || category === 'armor' || category === 'chip') {
    const ids = EQUIPMENT_BY_CATEGORY[category];
    return ids[rng.int(0, ids.length - 1)] as ItemId;
  }
  return category;
}

/** Floor tiles of a room that are not the exit. */
function roomFloorTiles(map: GameMap, room: Room): Position[] {
  const tiles: Position[] = [];
  for (let y = room.y; y < room.y + room.h; y++) {
    for (let x = room.x; x < room.x + room.w; x++) {
      if (getTile(map, { x, y }) === 'floor') tiles.push({ x, y });
    }
  }
  return tiles;
}

/**
 * Fills a floor's supply rooms. Every supply room holds SUPPLY_ITEMS_MIN..MAX
 * items on random floor tiles (several may share a tile). The floor's first
 * item is always an Oxygen Canister and its second always a weapon (balance
 * step 6b: without one the early floor is far too deadly), so every floor
 * offers both; the rest follow `LOOT_WEIGHTS`.
 * Uses its own seed stream and never touches the run's `rngState`.
 */
export function spawnLoot(seed: string, floor: number, map: GameMap): LootResult {
  const rng = new RandomGenerator(lootSeed(seed, floor));
  const items: GroundItem[] = [];
  for (const room of map.rooms.filter((r) => r.type === 'supply')) {
    const tiles = roomFloorTiles(map, room);
    if (tiles.length === 0) continue;
    const count = rng.int(SUPPLY_ITEMS_MIN, SUPPLY_ITEMS_MAX);
    for (let i = 0; i < count; i++) {
      const index = items.length;
      const item: ItemId = index === 0 ? 'oxygen-canister' : index === 1 ? pickWeapon(rng) : pickLoot(rng);
      const position = tiles[rng.int(0, tiles.length - 1)] as Position;
      items.push({ id: index + 1, item, position: { ...position } });
    }
  }
  return { items, nextItemId: items.length + 1 };
}

/**
 * What the enemy with id `enemyId` drops when defeated on `floor` of the run
 * `seed`: a consumable, or null (most of the time).
 */
export function rollDrop(seed: string, floor: number, enemyId: number): ConsumableId | null {
  const rng = new RandomGenerator(dropSeed(seed, floor, enemyId));
  if (rng.int(1, 100) > DROP_CHANCE_PERCENT) return null;
  return pickWeighted(rng, DROP_WEIGHTS);
}
