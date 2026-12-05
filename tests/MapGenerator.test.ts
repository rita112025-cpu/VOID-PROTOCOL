import { describe, expect, it } from 'vitest';
import { generateMap } from '../src/world/MapGenerator';
import { SPEC_SEEDS, STRESS_SEEDS } from './fixtures/seeds';
import { getRoom, getTile, roomCenter, tileIndex, type GameMap, type RoomType } from '../src/world/GameMap';
import { distanceField } from '../src/world/Pathfinding';

const SEEDS = SPEC_SEEDS;
const FLOORS = [1];

function forEachMap(fn: (map: GameMap, label: string) => void): void {
  for (const seed of SEEDS) {
    for (const floor of FLOORS) {
      fn(generateMap(seed, { floor }), `${seed} floor ${floor}`);
    }
  }
}

describe('MapGenerator', () => {
  it('connects every floor tile to the start room', () => {
    forEachMap((map, label) => {
      const dist = distanceField(map, roomCenter(getRoom(map, map.startRoomId)));
      map.tiles.forEach((tile, idx) => {
        if (tile !== 'wall') {
          expect(dist[idx], `${label}: tile ${idx} unreachable`).toBeGreaterThanOrEqual(0);
        }
      });
    });
  });

  it('contains every required room type', () => {
    const required: RoomType[] = ['start', 'exit', 'enemy', 'supply', 'event', 'boss'];
    forEachMap((map, label) => {
      const types = new Set(map.rooms.map((room) => room.type));
      for (const type of required) {
        expect(types.has(type), `${label}: missing ${type}`).toBe(true);
      }
      expect(map.rooms.filter((r) => r.type === 'start')).toHaveLength(1);
      expect(map.rooms.filter((r) => r.type === 'exit')).toHaveLength(1);
      expect(map.rooms.filter((r) => r.type === 'boss')).toHaveLength(1);
    });
  });

  it('creates 8 to 10 rooms per floor by default', () => {
    forEachMap((map, label) => {
      expect(map.rooms.length, label).toBeGreaterThanOrEqual(8);
      expect(map.rooms.length, label).toBeLessThanOrEqual(10);
    });
  });

  it('places exactly one exit tile, inside the exit room', () => {
    forEachMap((map, label) => {
      const exits = map.tiles.filter((t) => t === 'exit');
      expect(exits, label).toHaveLength(1);
      expect(getTile(map, roomCenter(getRoom(map, map.exitRoomId))), label).toBe('exit');
    });
  });

  it('places the boss room at least as far from the start as the exit', () => {
    forEachMap((map, label) => {
      const dist = distanceField(map, roomCenter(getRoom(map, map.startRoomId)));
      const at = (id: number): number => dist[tileIndex(map, roomCenter(getRoom(map, id)))] ?? -1;
      expect(at(map.bossRoomId), label).toBeGreaterThanOrEqual(at(map.exitRoomId));
    });
  });

  it('keeps the outer border solid wall', () => {
    forEachMap((map, label) => {
      for (let x = 0; x < map.width; x++) {
        expect(getTile(map, { x, y: 0 }), label).toBe('wall');
        expect(getTile(map, { x, y: map.height - 1 }), label).toBe('wall');
      }
      for (let y = 0; y < map.height; y++) {
        expect(getTile(map, { x: 0, y }), label).toBe('wall');
        expect(getTile(map, { x: map.width - 1, y }), label).toBe('wall');
      }
    });
  });

  it('generates an identical map for the same seed and floor', () => {
    for (const seed of SEEDS) {
      expect(generateMap(seed, { floor: 2 })).toEqual(generateMap(seed, { floor: 2 }));
    }
  });

  it('generates different maps for different seeds', () => {
    const layouts = new Set(SEEDS.map((seed) => generateMap(seed, { floor: 1 }).tiles.join('')));
    expect(layouts.size).toBe(SEEDS.length);
  });

  it('never fails to generate across 1000 fixed seeds', () => {
    const failures = STRESS_SEEDS.filter((seed) => {
      try {
        generateMap(seed, { floor: 1 });
        return false;
      } catch {
        return true;
      }
    });
    expect(failures).toEqual([]);
  });

  it('floor parameter: different floors of the same seed differ (multi-floor support, not used by Phase 1 runs)', () => {
    const a = generateMap('same', { floor: 1 });
    const b = generateMap('same', { floor: 2 });
    expect(a.tiles).not.toEqual(b.tiles);
  });
});
