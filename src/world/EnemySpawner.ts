import type { Position } from '../core/geometry';
import { RandomGenerator } from '../core/RandomGenerator';
import {
  ENEMIES_PER_ROOM,
  HUNTERS_PER_FLOOR,
  MIN_SPAWN_DISTANCE,
  RELAXED_SPAWN_DISTANCE,
  SPAWN_WEIGHTS,
  type EnemyKind,
  type SpawnableKind,
} from '../data/enemies';
import { createEnemy, type Enemy } from '../entities/Enemy';
import { getTile, tileIndex, type GameMap, type Room } from './GameMap';
import { distanceField } from './Pathfinding';

/**
 * Seed of the stream that places a floor's enemies. Separate from the map seed
 * and from the run RNG, so spawning never disturbs either.
 */
export function spawnSeed(seed: string, floor: number): string {
  return `${seed}:spawn:${floor}`;
}

export interface SpawnResult {
  /** Ids 1..n in ascending order; the Hunter, placed first but numbered last, has the highest id. */
  enemies: Enemy[];
  nextEnemyId: number;
  /** The walking-distance threshold that applied to the whole floor (0 when nothing could be placed). */
  minDistance: number;
}

function pickKind(rng: RandomGenerator): SpawnableKind {
  const kinds = Object.keys(SPAWN_WEIGHTS) as SpawnableKind[];
  const total = kinds.reduce((sum, kind) => sum + SPAWN_WEIGHTS[kind], 0);
  let roll = rng.int(1, total);
  for (const kind of kinds) {
    roll -= SPAWN_WEIGHTS[kind];
    if (roll <= 0) return kind;
  }
  return kinds[kinds.length - 1] as SpawnableKind;
}

/** Floor tiles of a room (not walls, not the exit) at least `minDistance` steps from the player start. */
function legalTiles(map: GameMap, room: Room, distance: number[], minDistance: number, taken: Set<number>): Position[] {
  const tiles: Position[] = [];
  for (let y = room.y; y < room.y + room.h; y++) {
    for (let x = room.x; x < room.x + room.w; x++) {
      const pos = { x, y };
      const index = tileIndex(map, pos);
      if (getTile(map, pos) !== 'floor' || taken.has(index)) continue;
      if ((distance[index] ?? -1) >= minDistance) tiles.push(pos);
    }
  }
  return tiles;
}

/**
 * Places a floor's enemies.
 *
 * - Only `enemy` rooms get enemies: 1–2 ordinary ones each (kind by weight),
 *   plus exactly one Hunter on the whole floor, in a randomly chosen enemy room.
 * - Tiles are floor tiles, never the exit, never shared, and at least
 *   `minDistance` walking steps (walls only block) from `playerStart`. The
 *   threshold is one number for the whole floor: MIN_SPAWN_DISTANCE if any enemy
 *   room has a tile that far away, otherwise RELAXED_SPAWN_DISTANCE. If even
 *   that finds no tile, nothing is placed (not reachable on generated maps; the
 *   tests prove it for 1000 seeds).
 * - Deterministic in (seed, floor, map, playerStart); uses only its own stream.
 * - Ordinary enemies are placed room by room in ascending room id; the Hunter
 *   is placed first (so it always fits) but gets the last id.
 */
export function spawnEnemies(seed: string, floor: number, map: GameMap, playerStart: Position): SpawnResult {
  const rooms = map.rooms.filter((room) => room.type === 'enemy').sort((a, b) => a.id - b.id);
  const distance = distanceField(map, playerStart);
  const empty = new Set<number>();

  const threshold = [MIN_SPAWN_DISTANCE, RELAXED_SPAWN_DISTANCE].find((minDistance) =>
    rooms.some((room) => legalTiles(map, room, distance, minDistance, empty).length > 0),
  );
  if (threshold === undefined) return { enemies: [], nextEnemyId: 1, minDistance: 0 };

  const rng = new RandomGenerator(spawnSeed(seed, floor));
  const taken = new Set<number>();
  interface Placement {
    kind: EnemyKind;
    position: Position;
  }

  /** Claims a random legal tile of `room` for an enemy of `kind`, or null when the room has none left. */
  const place = (kind: EnemyKind, room: Room): Placement | null => {
    const options = legalTiles(map, room, distance, threshold, taken);
    if (options.length === 0) return null;
    const position = rng.pick(options);
    taken.add(tileIndex(map, position));
    return { kind, position };
  };

  // Hunters first, so they are guaranteed a tile; they are numbered last below.
  const hunters: Placement[] = [];
  for (let i = 0; i < HUNTERS_PER_FLOOR; i++) {
    const hosts = rooms.filter((room) => legalTiles(map, room, distance, threshold, taken).length > 0);
    if (hosts.length === 0) break;
    const spot = place('hunter', rng.pick(hosts));
    if (spot) hunters.push(spot);
  }

  const placements: Placement[] = [];
  for (const room of rooms) {
    const count = rng.int(ENEMIES_PER_ROOM.min, ENEMIES_PER_ROOM.max);
    for (let i = 0; i < count; i++) {
      const spot = place(pickKind(rng), room);
      if (!spot) break;
      placements.push(spot);
    }
  }

  const enemies = [...placements, ...hunters].map((entry, index) => createEnemy(entry.kind, index + 1, entry.position));
  return { enemies, nextEnemyId: enemies.length + 1, minDistance: threshold };
}
