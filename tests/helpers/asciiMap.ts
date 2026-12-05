import type { GameMap, Room, RoomType, Tile } from '../../src/world/GameMap';

/** Builds a bare map from ASCII rows: '#' wall, '.' floor, 'E' exit. */
export function mapFrom(rows: string[]): GameMap {
  const tiles: Tile[] = rows
    .join('')
    .split('')
    .map((c) => (c === '#' ? 'wall' : c === 'E' ? 'exit' : 'floor'));
  return {
    floor: 1,
    width: rows[0]!.length,
    height: rows.length,
    tiles,
    rooms: [],
    startRoomId: 0,
    exitRoomId: 0,
    bossRoomId: 0,
  };
}

/** Like `mapFrom`, with rectangular rooms attached (`{ x, y, w, h, type }`, ids numbered from 0). */
export function mapWithRooms(rows: string[], rooms: Array<Omit<Room, 'id' | 'type'> & { type: RoomType }>): GameMap {
  return { ...mapFrom(rows), rooms: rooms.map((room, id) => ({ ...room, id })) };
}
