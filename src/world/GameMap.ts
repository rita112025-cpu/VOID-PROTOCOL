import type { Position } from '../core/geometry';

export type Tile = 'wall' | 'floor' | 'exit';

export type RoomType = 'start' | 'exit' | 'enemy' | 'supply' | 'event' | 'boss' | 'empty';

export interface Room {
  id: number;
  x: number;
  y: number;
  w: number;
  h: number;
  type: RoomType;
}

/** Plain data only, so a map can be serialized into a save file as-is. */
export interface GameMap {
  floor: number;
  width: number;
  height: number;
  tiles: Tile[];
  rooms: Room[];
  startRoomId: number;
  exitRoomId: number;
  bossRoomId: number;
}

export function inBounds(map: Pick<GameMap, 'width' | 'height'>, pos: Position): boolean {
  return pos.x >= 0 && pos.y >= 0 && pos.x < map.width && pos.y < map.height;
}

export function tileIndex(map: Pick<GameMap, 'width'>, pos: Position): number {
  return pos.y * map.width + pos.x;
}

export function getTile(map: GameMap, pos: Position): Tile {
  if (!inBounds(map, pos)) {
    return 'wall';
  }
  return map.tiles[tileIndex(map, pos)] ?? 'wall';
}

export function isPassable(map: GameMap, pos: Position): boolean {
  return getTile(map, pos) !== 'wall';
}

export function roomCenter(room: Room): Position {
  return { x: room.x + Math.floor(room.w / 2), y: room.y + Math.floor(room.h / 2) };
}

export function roomContains(room: Room, pos: Position): boolean {
  return pos.x >= room.x && pos.y >= room.y && pos.x < room.x + room.w && pos.y < room.y + room.h;
}

export function getRoom(map: GameMap, id: number): Room {
  const room = map.rooms.find((r) => r.id === id);
  if (!room) {
    throw new Error(`Room ${id} not found on floor ${map.floor}`);
  }
  return room;
}

export function roomAt(map: GameMap, pos: Position): Room | undefined {
  return map.rooms.find((room) => roomContains(room, pos));
}
