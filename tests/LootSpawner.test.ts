import { describe, expect, it } from 'vitest';
import { createNewGame, startRun } from '../src/core/GameEngine';
import { SUPPLY_ITEMS_MAX, SUPPLY_ITEMS_MIN } from '../src/data/balance';
import { EQUIPMENT_IDS, ITEM_IDS } from '../src/data/items';
import { validateGameState } from '../src/systems/SaveSchema';
import { getTile, roomAt } from '../src/world/GameMap';
import { dropSeed, lootSeed, spawnLoot } from '../src/world/LootSpawner';
import { generateMap } from '../src/world/MapGenerator';
import { WEAPON_IDS } from '../src/data/weapons';
import { SPEC_SEEDS, STRESS_SEEDS } from './fixtures/seeds';
import { mapWithRooms } from './helpers/asciiMap';

const FLOORS = [1, 2, 3];

function loot(seed: string, floor: number) {
  const map = generateMap(seed, { floor });
  return { map, ...spawnLoot(seed, floor, map) };
}

describe('seed streams', () => {
  it('have their own readable names, separate from the map, enemy and run streams', () => {
    expect(lootSeed('abc', 2)).toBe('abc:loot:2');
    expect(dropSeed('abc', 2, 7)).toBe('abc:drop:2:7');
  });
});

describe('every floor offers an Oxygen Canister and a piece of equipment', () => {
  // The 1000 stress seeds check floor 1; the 100 fixed seeds also check floors 2 and 3. (Keeps the whole
  // suite light: the slower real-run tests elsewhere have a 5 second limit and run in parallel with this one.)
  const cases: Array<[string, number[]]> = [
    ...SPEC_SEEDS.map((seed): [string, number[]] => [seed, FLOORS]),
    ...STRESS_SEEDS.map((seed): [string, number[]] => [seed, [1]]),
  ];
  it.each(cases)('seed %s, floors %j', (seed, floors) => {
    for (const floor of floors) {
      const { map, items, nextItemId } = loot(seed, floor);
      const label = `${seed} floor ${floor}`;
      expect(items.length, label).toBeGreaterThanOrEqual(SUPPLY_ITEMS_MIN);
      expect(items.some((i) => i.item === 'oxygen-canister'), label).toBe(true);
      expect(items.some((i) => (EQUIPMENT_IDS as readonly string[]).includes(i.item)), label).toBe(true);
      // The guarantees are the first two items, so they cannot be lost to chance.
      expect(items[0]!.item, label).toBe('oxygen-canister');
      // Balance step 6b: the guaranteed piece of equipment is always a weapon (was: any equipment).
      expect(WEAPON_IDS as readonly string[], label).toContain(items[1]!.item);

      expect(items.map((i) => i.id), label).toEqual(items.map((_, i) => i + 1));
      expect(nextItemId, label).toBe(items.length + 1);
      for (const item of items) {
        expect(ITEM_IDS as readonly string[], label).toContain(item.item);
        expect(getTile(map, item.position), `${label} tile`).toBe('floor');
        expect(roomAt(map, item.position)?.type, `${label} room`).toBe('supply');
      }
      const supplyRooms = map.rooms.filter((r) => r.type === 'supply').length;
      expect(items.length, label).toBeGreaterThanOrEqual(supplyRooms * SUPPLY_ITEMS_MIN);
      expect(items.length, label).toBeLessThanOrEqual(supplyRooms * SUPPLY_ITEMS_MAX);
    }
  });
});

describe('determinism and variety', () => {
  it('the same seed and floor give the same items; the floor and the seed change them', () => {
    expect(loot('same', 1)).toEqual(loot('same', 1));
    const variants = new Set(SPEC_SEEDS.map((seed) => JSON.stringify(loot(seed, 1).items)));
    expect(variants.size).toBeGreaterThan(50);
    expect(JSON.stringify(loot('floors', 1).items)).not.toBe(JSON.stringify(loot('floors', 2).items));
  });

  it('over many floors every kind of item turns up (so the weights reach all of them)', () => {
    const seen = new Set<string>();
    for (const seed of STRESS_SEEDS) for (const item of loot(seed, 1).items) seen.add(item.item);
    expect([...seen].sort()).toEqual([...ITEM_IDS].sort());
  });

  it('does not depend on, or change, the run random generator', () => {
    for (const seed of SPEC_SEEDS) expect(startRun(seed).rngState, seed).toBe(createNewGame(seed).rngState);
  });
});

describe('a run with loot is a valid state', () => {
  it.each(SPEC_SEEDS)('startRun seed %s passes validation after a JSON round trip', (seed) => {
    const state = startRun(seed);
    expect(validateGameState(JSON.parse(JSON.stringify(state)))).toBeNull();
    expect(state.groundItems.length).toBeGreaterThan(0);
  });
});

describe('the stream and the tiles are what the rules say', () => {
  it('the floor number is part of the stream: the same map and seed give different items on another floor', () => {
    let differing = 0;
    for (const seed of SPEC_SEEDS.slice(0, 20)) {
      const map = generateMap(seed, { floor: 1 });
      if (JSON.stringify(spawnLoot(seed, 1, map).items) !== JSON.stringify(spawnLoot(seed, 2, map).items)) differing += 1;
    }
    expect(differing).toBe(20);
  });

  it('never puts an item on an exit tile, even inside a supply room (hand-made map)', () => {
    const map = mapWithRooms(['#######', '#.E...#', '#.....#', '#######'], [{ x: 1, y: 1, w: 5, h: 2, type: 'supply' }]);
    for (const seed of STRESS_SEEDS.slice(0, 200)) {
      for (const item of spawnLoot(seed, 1, map).items) {
        expect(getTile(map, item.position), seed).toBe('floor');
      }
    }
  });

  it('a map without any supply room gets no items rather than an error', () => {
    const map = mapWithRooms(['#####', '#...#', '#####'], [{ x: 1, y: 1, w: 3, h: 1, type: 'enemy' }]);
    expect(spawnLoot('none', 1, map)).toEqual({ items: [], nextItemId: 1 });
  });
});
