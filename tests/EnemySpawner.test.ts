import { describe, expect, it } from 'vitest';
import { createNewGame } from '../src/core/GameEngine';
import type { Position } from '../src/core/geometry';
import {
  ENEMIES_PER_ROOM,
  HUNTERS_PER_FLOOR,
  MIN_SPAWN_DISTANCE,
  RELAXED_SPAWN_DISTANCE,
  SPAWN_WEIGHTS,
  type SpawnableKind,
} from '../src/data/enemies';
import { createEnemy } from '../src/entities/Enemy';
import { getTile, roomAt, roomCenter, tileIndex, getRoom, type GameMap } from '../src/world/GameMap';
import { spawnEnemies, spawnSeed, type SpawnResult } from '../src/world/EnemySpawner';
import { generateMap } from '../src/world/MapGenerator';
import { distanceField } from '../src/world/Pathfinding';
import { SPEC_SEEDS, STRESS_SEEDS } from './fixtures/seeds';
import { mapWithRooms } from './helpers/asciiMap';

interface Case {
  seed: string;
  floor: number;
  map: GameMap;
  start: Position;
  result: SpawnResult;
}

function spawnCase(seed: string, floor = 1): Case {
  const map = generateMap(seed, { floor });
  const start = roomCenter(getRoom(map, map.startRoomId));
  return { seed, floor, map, start, result: spawnEnemies(seed, floor, map, start) };
}

const cases = SPEC_SEEDS.map((seed) => spawnCase(seed));

describe('spawnEnemies on generated maps (seeds 1..100, floor 1)', () => {
  it('puts every enemy on a free floor tile of an enemy room: not a wall, not the exit, never shared', () => {
    for (const { seed, map, result } of cases) {
      const seen = new Set<number>();
      for (const enemy of result.enemies) {
        const label = `seed ${seed} enemy ${enemy.id}`;
        expect(getTile(map, enemy.position), label).toBe('floor');
        expect(roomAt(map, enemy.position)?.type, label).toBe('enemy');
        const index = tileIndex(map, enemy.position);
        expect(seen.has(index), `${label} overlaps another enemy`).toBe(false);
        seen.add(index);
      }
    }
  });

  it('never places an enemy in the start, exit, boss, supply, event or empty rooms', () => {
    for (const { seed, map, result } of cases) {
      const others = new Set(['start', 'exit', 'boss', 'supply', 'event', 'empty']);
      for (const enemy of result.enemies) {
        expect(others.has(roomAt(map, enemy.position)?.type ?? 'none'), `seed ${seed}`).toBe(false);
      }
    }
  });

  it('keeps every enemy at least minDistance walking steps from the player start', () => {
    for (const { seed, map, start, result } of cases) {
      const distance = distanceField(map, start);
      expect([MIN_SPAWN_DISTANCE, RELAXED_SPAWN_DISTANCE], `seed ${seed}`).toContain(result.minDistance);
      for (const enemy of result.enemies) {
        expect(distance[tileIndex(map, enemy.position)], `seed ${seed} enemy ${enemy.id}`).toBeGreaterThanOrEqual(result.minDistance);
      }
    }
  });

  it('places exactly one Hunter per floor, in an enemy room, and gives it the highest id', () => {
    for (const { seed, map, result } of cases) {
      const hunters = result.enemies.filter((e) => e.kind === 'hunter');
      expect(hunters, `seed ${seed}`).toHaveLength(HUNTERS_PER_FLOOR);
      expect(roomAt(map, hunters[0]!.position)?.type, `seed ${seed}`).toBe('enemy');
      expect(hunters[0]!.id, `seed ${seed}`).toBe(Math.max(...result.enemies.map((e) => e.id)));
      expect(result.enemies.at(-1)!.kind).toBe('hunter');
    }
  });

  it('places 1–2 ordinary enemies per enemy room at most, and at least one enemy on the floor', () => {
    for (const { seed, map, result } of cases) {
      expect(result.enemies.length, `seed ${seed}`).toBeGreaterThanOrEqual(1);
      const perRoom = new Map<number, number>();
      for (const enemy of result.enemies.filter((e) => e.kind !== 'hunter')) {
        const id = roomAt(map, enemy.position)!.id;
        perRoom.set(id, (perRoom.get(id) ?? 0) + 1);
      }
      for (const [room, count] of perRoom) {
        expect(count, `seed ${seed} room ${room}`).toBeLessThanOrEqual(ENEMIES_PER_ROOM.max);
      }
    }
  });

  it('numbers enemies 1..n in order, sets nextEnemyId to n + 1, and creates them fresh', () => {
    for (const { seed, result } of cases) {
      result.enemies.forEach((enemy, i) => {
        expect(enemy, `seed ${seed}`).toEqual(createEnemy(enemy.kind, i + 1, enemy.position));
      });
      expect(result.nextEnemyId).toBe(result.enemies.length + 1);
    }
  });

  it('draws all three ordinary kinds across the 100 seeds', () => {
    const counts: Record<SpawnableKind, number> = { drone: 0, robot: 0, mutant: 0 };
    for (const { result } of cases) {
      for (const enemy of result.enemies) {
        // Phase 4: Enemy.kind also allows the special kinds, which the spawner never draws; type-only cast.
        if (enemy.kind !== 'hunter') counts[enemy.kind as SpawnableKind] += 1;
      }
    }
    for (const kind of Object.keys(SPAWN_WEIGHTS) as SpawnableKind[]) {
      expect(counts[kind], kind).toBeGreaterThan(0);
    }
  });

  it('is deterministic: the same seed and floor give identical results', () => {
    for (const seed of SPEC_SEEDS) {
      expect(spawnCase(seed).result).toEqual(spawnCase(seed).result);
    }
  });

  it('gives each of the 100 seeds its own layout', () => {
    const layouts = new Set(cases.map(({ result }) => JSON.stringify(result.enemies.map((e) => [e.kind, e.position.x, e.position.y]))));
    expect(layouts.size).toBe(SPEC_SEEDS.length);
  });

  it('gives different floors of one seed different enemies', () => {
    const one = spawnCase('same-seed', 1).result.enemies.map((e) => [e.kind, e.position]);
    const two = spawnCase('same-seed', 2).result.enemies.map((e) => [e.kind, e.position]);
    expect(two).not.toEqual(one);
  });

  it('uses its own random stream: the stream seed differs from the map and run seeds', () => {
    expect(spawnSeed('abc', 1)).toBe('abc:spawn:1');
    expect(spawnSeed('abc', 2)).not.toBe(spawnSeed('abc', 1));
    expect(spawnSeed('abc', 1)).not.toBe('abc:run');
  });

  it('does not change the map or consume the run RNG', () => {
    for (const seed of SPEC_SEEDS.slice(0, 20)) {
      const before = createNewGame(seed);
      spawnEnemies(seed, 1, before.map, before.player.position);
      const after = createNewGame(seed);
      expect(after.map).toEqual(before.map);
      expect(after.rngState).toBe(before.rngState);
    }
  });
});

describe('spawnEnemies over 1000 fixed seeds and floors 1–3 (the exact-one-Hunter decision always holds)', () => {
  it('finds a legal tile for the Hunter on every map, with a threshold of 4 or 8', () => {
    const failures: string[] = [];
    for (const seed of STRESS_SEEDS) {
      const { result } = spawnCase(seed);
      const hunters = result.enemies.filter((e) => e.kind === 'hunter').length;
      if (hunters !== HUNTERS_PER_FLOOR || result.minDistance < RELAXED_SPAWN_DISTANCE) failures.push(`${seed}: hunters=${hunters} minDistance=${result.minDistance}`);
    }
    expect(failures).toEqual([]);
  });

  // Documents what was measured when the spawner was written (1000 seeds: all used the full
  // threshold of 8; the relaxed 4 is a safety net that never triggered). If a later change to
  // map generation makes this fail, the fallback has started to matter and deserves a look.
  it('currently never needs the relaxed distance', () => {
    const relaxed = STRESS_SEEDS.filter((seed) => spawnCase(seed).result.minDistance !== MIN_SPAWN_DISTANCE);
    expect(relaxed).toEqual([]);
  });

  it('holds on floors 2 and 3 as well (seeds 1..100)', () => {
    for (const floor of [2, 3]) {
      for (const seed of SPEC_SEEDS) {
        const { result } = spawnCase(seed, floor);
        expect(result.enemies.filter((e) => e.kind === 'hunter'), `seed ${seed} floor ${floor}`).toHaveLength(1);
        expect(result.minDistance, `seed ${seed} floor ${floor}`).toBeGreaterThanOrEqual(RELAXED_SPAWN_DISTANCE);
      }
    }
  });
});

describe('spawnEnemies on hand-drawn corridors (the distance rule and its fallbacks)', () => {
  const startAt = { x: 1, y: 1 };
  const SEEDS = Array.from({ length: 30 }, (_, i) => `hand-${i}`);

  it('uses a threshold of 8 when the enemy room reaches that far, and only uses tiles that far', () => {
    // Start at x=1; the enemy room spans x=5..12, i.e. distances 4..11.
    const map = mapWithRooms(['##############', '#............#', '##############'], [
      { x: 1, y: 1, w: 3, h: 1, type: 'start' },
      { x: 5, y: 1, w: 8, h: 1, type: 'enemy' },
    ]);
    for (const seed of SEEDS) {
      const { enemies, minDistance } = spawnEnemies(seed, 1, map, startAt);
      expect(minDistance).toBe(8);
      expect(enemies.length).toBeGreaterThanOrEqual(2);
      for (const enemy of enemies) expect(enemy.position.x - startAt.x, seed).toBeGreaterThanOrEqual(8);
    }
  });

  it('relaxes the whole floor to 4 when the enemy room only has tiles at distance 4–7', () => {
    const map = mapWithRooms(['##########', '#........#', '##########'], [
      { x: 1, y: 1, w: 3, h: 1, type: 'start' },
      { x: 5, y: 1, w: 4, h: 1, type: 'enemy' },
    ]);
    for (const seed of SEEDS) {
      const { enemies, minDistance } = spawnEnemies(seed, 1, map, startAt);
      expect(minDistance).toBe(4);
      expect(enemies.filter((e) => e.kind === 'hunter')).toHaveLength(1);
      for (const enemy of enemies) expect(enemy.position.x - startAt.x).toBeGreaterThanOrEqual(4);
    }
  });

  it('places nothing, without throwing, when no enemy-room tile is even 4 steps away (not reachable on generated maps)', () => {
    const map = mapWithRooms(['#######', '#.....#', '#######'], [
      { x: 1, y: 1, w: 1, h: 1, type: 'start' },
      { x: 2, y: 1, w: 3, h: 1, type: 'enemy' },
    ]);
    expect(spawnEnemies('x', 1, map, startAt)).toEqual({ enemies: [], nextEnemyId: 1, minDistance: 0 });
  });

  it('places nothing on a floor without enemy rooms', () => {
    const map = mapWithRooms(['##########', '#........#', '##########'], [{ x: 1, y: 1, w: 8, h: 1, type: 'start' }]);
    expect(spawnEnemies('x', 1, map, startAt).enemies).toEqual([]);
  });

  it('ignores boss rooms and other room types even when they have far-away floor', () => {
    const map = mapWithRooms(['##############', '#............#', '##############'], [
      { x: 1, y: 1, w: 3, h: 1, type: 'start' },
      { x: 5, y: 1, w: 4, h: 1, type: 'boss' },
      { x: 9, y: 1, w: 4, h: 1, type: 'supply' },
    ]);
    expect(spawnEnemies('x', 1, map, startAt).enemies).toEqual([]);
  });

  it('never uses the exit tile, and places only as many enemies as there are free tiles', () => {
    // The enemy room x=9..12 holds the exit at x=10, so only 3 free floor tiles exist.
    const map = mapWithRooms(['##############', '#.........E...#', '##############'], [
      { x: 1, y: 1, w: 3, h: 1, type: 'start' },
      { x: 9, y: 1, w: 4, h: 1, type: 'enemy' },
    ]);
    for (const seed of SEEDS) {
      const { enemies } = spawnEnemies(seed, 1, map, startAt);
      expect(enemies.length).toBeLessThanOrEqual(3);
      expect(enemies.filter((e) => e.kind === 'hunter')).toHaveLength(1);
      for (const enemy of enemies) expect(enemy.position).not.toEqual({ x: 10, y: 1 });
      expect(new Set(enemies.map((e) => e.position.x)).size).toBe(enemies.length);
    }
  });
});
