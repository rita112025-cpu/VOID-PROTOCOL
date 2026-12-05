import { manhattan, type Position } from '../core/geometry';
import { RandomGenerator, normalizeSeed } from '../core/RandomGenerator';
import { roomCenter, tileIndex, type GameMap, type Room, type Tile } from './GameMap';
import { distanceField } from './Pathfinding';
import { MIN_ROOMS, assignRoomTypes, placeRooms } from './RoomGenerator';

export interface MapGenOptions {
  floor: number;
  width?: number;
  height?: number;
  minRooms?: number;
  maxRooms?: number;
}

export const DEFAULT_MAP_WIDTH = 48;
export const DEFAULT_MAP_HEIGHT = 32;
const GENERATION_ATTEMPTS = 50;

/** Per-floor seed so each floor differs but the whole run stays reproducible. */
export function floorSeed(seed: number | string, floor: number): number {
  return normalizeSeed(`${normalizeSeed(seed)}:floor:${floor}`);
}

export function generateMap(seed: number | string, options: MapGenOptions): GameMap {
  const width = options.width ?? DEFAULT_MAP_WIDTH;
  const height = options.height ?? DEFAULT_MAP_HEIGHT;
  const minRooms = Math.max(options.minRooms ?? 8, MIN_ROOMS);
  const maxRooms = Math.max(options.maxRooms ?? 10, minRooms);
  const rng = new RandomGenerator(floorSeed(seed, options.floor));

  for (let attempt = 0; attempt < GENERATION_ATTEMPTS; attempt++) {
    const map = tryGenerate(rng, options.floor, width, height, rng.int(minRooms, maxRooms), minRooms);
    if (map) return map;
  }
  throw new MapGenerationError(seed, options.floor);
}

/** Thrown when no valid layout is found for a seed; callers should ask for another seed. */
export class MapGenerationError extends Error {
  constructor(
    readonly seed: number | string,
    readonly floor: number,
  ) {
    super(`Map generation failed for seed "${seed}" floor ${floor}`);
    this.name = 'MapGenerationError';
  }
}

function tryGenerate(
  rng: RandomGenerator,
  floor: number,
  width: number,
  height: number,
  targetRooms: number,
  minRooms: number,
): GameMap | null {
  const rooms = placeRooms(rng, width, height, targetRooms);
  if (rooms.length < minRooms) return null;

  const tiles = new Array<Tile>(width * height).fill('wall');
  const grid = { width };
  for (const room of rooms) {
    for (let y = room.y; y < room.y + room.h; y++) {
      for (let x = room.x; x < room.x + room.w; x++) {
        tiles[tileIndex(grid, { x, y })] = 'floor';
      }
    }
  }
  for (const [a, b] of connectionPairs(rng, rooms)) {
    carveCorridor(rng, tiles, width, roomCenter(a), roomCenter(b));
  }

  const startRoom = rng.pick(rooms);
  const draft: GameMap = { floor, width, height, tiles, rooms, startRoomId: startRoom.id, exitRoomId: -1, bossRoomId: -1 };
  const dist = distanceField(draft, roomCenter(startRoom));
  const roomDistances = rooms.map((room) => dist[tileIndex(draft, roomCenter(room))] ?? -1);
  // Corridors form a spanning tree, so this only guards against a broken invariant.
  if (roomDistances.some((d) => d < 0)) return null;

  const roles = assignRoomTypes(rng, rooms, startRoom.id, roomDistances);
  const exitRoom = rooms.find((room) => room.id === roles.exitRoomId) as Room;
  tiles[tileIndex(draft, roomCenter(exitRoom))] = 'exit';

  return { ...draft, ...roles };
}

/**
 * Minimum spanning tree over room centers (Prim), which guarantees every room
 * is connected, plus a couple of extra edges so floors have loops.
 */
function connectionPairs(rng: RandomGenerator, rooms: Room[]): Array<[Room, Room]> {
  const pairs: Array<[Room, Room]> = [];
  const connected = new Set<number>([0]);
  while (connected.size < rooms.length) {
    let best: [Room, Room] | null = null;
    let bestDist = Infinity;
    for (const a of rooms) {
      if (!connected.has(a.id)) continue;
      for (const b of rooms) {
        if (connected.has(b.id)) continue;
        const d = manhattan(roomCenter(a), roomCenter(b));
        if (d < bestDist) {
          bestDist = d;
          best = [a, b];
        }
      }
    }
    if (!best) break;
    pairs.push(best);
    connected.add(best[1].id);
  }

  const extraEdges = rng.int(1, 2);
  for (let i = 0; i < extraEdges; i++) {
    const a = rng.pick(rooms);
    const b = rng.pick(rooms);
    if (a.id !== b.id) pairs.push([a, b]);
  }
  return pairs;
}

/** L-shaped corridor between two points; the bend direction is random. */
function carveCorridor(rng: RandomGenerator, tiles: Tile[], width: number, from: Position, to: Position): void {
  const grid = { width };
  const carve = (x: number, y: number): void => {
    const idx = tileIndex(grid, { x, y });
    if (tiles[idx] === 'wall') tiles[idx] = 'floor';
  };
  const horizontal = (y: number, x1: number, x2: number): void => {
    for (let x = Math.min(x1, x2); x <= Math.max(x1, x2); x++) carve(x, y);
  };
  const vertical = (x: number, y1: number, y2: number): void => {
    for (let y = Math.min(y1, y2); y <= Math.max(y1, y2); y++) carve(x, y);
  };

  if (rng.chance(0.5)) {
    horizontal(from.y, from.x, to.x);
    vertical(to.x, from.y, to.y);
  } else {
    vertical(from.x, from.y, to.y);
    horizontal(to.y, from.x, to.x);
  }
}
