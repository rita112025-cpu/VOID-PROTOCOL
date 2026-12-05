import { describe, expect, it } from 'vitest';
import { manhattan, samePosition } from '../src/core/geometry';
import { isPassable, type GameMap, type Tile } from '../src/world/GameMap';
import { distanceField, findPath } from '../src/world/Pathfinding';

/** Builds a map from ASCII rows: '#' wall, '.' floor. */
function mapFrom(rows: string[]): GameMap {
  const tiles: Tile[] = rows.join('').split('').map((c) => (c === '#' ? 'wall' : 'floor'));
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

const MAZE = mapFrom([
  '#######',
  '#.....#',
  '#####.#',
  '#.....#',
  '#.#####',
  '#.....#',
  '#######',
]);

describe('Pathfinding', () => {
  it('finds the shortest path around walls', () => {
    const path = findPath(MAZE, { x: 1, y: 1 }, { x: 5, y: 5 });
    expect(path).not.toBeNull();
    expect(path).toHaveLength(16);
    expect(samePosition(path!.at(-1)!, { x: 5, y: 5 })).toBe(true);
  });

  it('never routes through walls and only takes single steps', () => {
    const path = findPath(MAZE, { x: 1, y: 1 }, { x: 5, y: 5 })!;
    let prev = { x: 1, y: 1 };
    for (const pos of path) {
      expect(isPassable(MAZE, pos)).toBe(true);
      expect(manhattan(prev, pos)).toBe(1);
      prev = pos;
    }
  });

  it('returns null when the goal is a wall or sealed off', () => {
    expect(findPath(MAZE, { x: 1, y: 1 }, { x: 0, y: 0 })).toBeNull();
    const sealed = mapFrom(['#####', '#.#.#', '#####']);
    expect(findPath(sealed, { x: 1, y: 1 }, { x: 3, y: 1 })).toBeNull();
  });

  it('returns an empty path when already at the goal', () => {
    expect(findPath(MAZE, { x: 1, y: 1 }, { x: 1, y: 1 })).toEqual([]);
  });

  it('treats blocked tiles as obstacles but still allows a blocked goal', () => {
    const open = mapFrom(['#####', '#...#', '#####']);
    const blocker = { x: 2, y: 1 };
    const isBlocked = (p: { x: number; y: number }): boolean => samePosition(p, blocker);
    expect(findPath(open, { x: 1, y: 1 }, { x: 3, y: 1 }, isBlocked)).toBeNull();
    expect(findPath(open, { x: 1, y: 1 }, blocker, isBlocked)).toEqual([blocker]);
  });

  it('computes BFS distances and marks walls unreachable', () => {
    const dist = distanceField(MAZE, { x: 1, y: 1 });
    expect(dist[5 * 7 + 5]).toBe(16);
    expect(dist[0]).toBe(-1);
  });
});
