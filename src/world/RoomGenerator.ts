import type { RandomGenerator } from '../core/RandomGenerator';
import type { Room, RoomType } from './GameMap';

export interface RoomSizeLimits {
  minW: number;
  maxW: number;
  minH: number;
  maxH: number;
}

export const DEFAULT_ROOM_SIZE: RoomSizeLimits = { minW: 5, maxW: 9, minH: 4, maxH: 7 };

/** Rooms keep at least this many wall tiles between them. */
const ROOM_GAP = 2;
const PLACEMENT_ATTEMPTS = 400;

function overlaps(a: Room, b: Room): boolean {
  return (
    a.x - ROOM_GAP < b.x + b.w &&
    a.x + a.w + ROOM_GAP > b.x &&
    a.y - ROOM_GAP < b.y + b.h &&
    a.y + a.h + ROOM_GAP > b.y
  );
}

/**
 * Places up to `targetCount` non-overlapping rectangles inside the map,
 * leaving the outer border as wall. All rooms start as 'empty'.
 */
export function placeRooms(
  rng: RandomGenerator,
  mapWidth: number,
  mapHeight: number,
  targetCount: number,
  size: RoomSizeLimits = DEFAULT_ROOM_SIZE,
): Room[] {
  const rooms: Room[] = [];
  for (let attempt = 0; attempt < PLACEMENT_ATTEMPTS && rooms.length < targetCount; attempt++) {
    const w = rng.int(size.minW, size.maxW);
    const h = rng.int(size.minH, size.maxH);
    const candidate: Room = {
      id: rooms.length,
      x: rng.int(1, mapWidth - w - 1),
      y: rng.int(1, mapHeight - h - 1),
      w,
      h,
      type: 'empty',
    };
    if (rooms.every((room) => !overlaps(room, candidate))) {
      rooms.push(candidate);
    }
  }
  return rooms;
}

/** Room types every floor must contain besides start / exit / boss. */
const REQUIRED_TYPES: readonly RoomType[] = ['enemy', 'supply', 'event'];
const FILLER_TYPES: readonly RoomType[] = ['enemy', 'enemy', 'supply', 'event', 'empty'];

export const MIN_ROOMS = 3 + REQUIRED_TYPES.length;

export interface RoomRoles {
  startRoomId: number;
  exitRoomId: number;
  bossRoomId: number;
}

/**
 * Assigns room types. `distanceFromStart[i]` is the walking distance from the
 * start room to room i. The boss room is the farthest room and the exit the
 * second farthest, so the exit is deep in the floor but never behind the boss.
 */
export function assignRoomTypes(
  rng: RandomGenerator,
  rooms: Room[],
  startRoomId: number,
  distanceFromStart: readonly number[],
): RoomRoles {
  if (rooms.length < MIN_ROOMS) {
    throw new RangeError(`assignRoomTypes(): need at least ${MIN_ROOMS} rooms, got ${rooms.length}`);
  }
  const others = rooms
    .filter((room) => room.id !== startRoomId)
    .sort((a, b) => (distanceFromStart[b.id] ?? 0) - (distanceFromStart[a.id] ?? 0) || a.id - b.id);

  const [boss, exit, ...rest] = others as [Room, Room, ...Room[]];
  const start = rooms.find((room) => room.id === startRoomId);
  if (!start) {
    throw new Error(`Start room ${startRoomId} not found`);
  }
  start.type = 'start';
  boss.type = 'boss';
  exit.type = 'exit';

  const shuffled = rng.shuffle(rest);
  shuffled.forEach((room, i) => {
    room.type = REQUIRED_TYPES[i] ?? rng.pick(FILLER_TYPES);
  });

  return { startRoomId, exitRoomId: exit.id, bossRoomId: boss.id };
}
