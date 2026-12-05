import { DIRECTIONS, step, samePosition, type Position } from '../core/geometry';
import { inBounds, isPassable, tileIndex, type GameMap } from './GameMap';

/** Extra blocker on top of walls, e.g. tiles occupied by other units. */
export type BlockCheck = (pos: Position) => boolean;

function canEnter(map: GameMap, pos: Position, isBlocked?: BlockCheck): boolean {
  return isPassable(map, pos) && !(isBlocked?.(pos) ?? false);
}

/** BFS step distance from `from` to every tile; -1 means unreachable. */
export function distanceField(map: GameMap, from: Position, isBlocked?: BlockCheck): number[] {
  const dist = new Array<number>(map.width * map.height).fill(-1);
  if (!inBounds(map, from) || !isPassable(map, from)) {
    return dist;
  }
  dist[tileIndex(map, from)] = 0;
  const queue: Position[] = [from];
  for (let head = 0; head < queue.length; head++) {
    const current = queue[head] as Position;
    const base = dist[tileIndex(map, current)] as number;
    for (const dir of DIRECTIONS) {
      const next = step(current, dir);
      if (!inBounds(map, next) || !canEnter(map, next, isBlocked)) continue;
      const idx = tileIndex(map, next);
      if (dist[idx] !== -1) continue;
      dist[idx] = base + 1;
      queue.push(next);
    }
  }
  return dist;
}

/**
 * Shortest 4-directional path (BFS; every step costs 1).
 * Returns the steps after `from`, ending at `to`; [] if already there; null if unreachable.
 * `to` itself is not subject to `isBlocked`, so callers can path toward an occupied target.
 */
export function findPath(
  map: GameMap,
  from: Position,
  to: Position,
  isBlocked?: BlockCheck,
): Position[] | null {
  if (samePosition(from, to)) return [];
  if (!inBounds(map, to) || !isPassable(map, to)) return null;

  const parent = new Map<number, Position>();
  const visited = new Set<number>([tileIndex(map, from)]);
  const queue: Position[] = [from];
  const goal = tileIndex(map, to);

  for (let head = 0; head < queue.length; head++) {
    const current = queue[head] as Position;
    for (const dir of DIRECTIONS) {
      const next = step(current, dir);
      if (!inBounds(map, next)) continue;
      const idx = tileIndex(map, next);
      if (visited.has(idx)) continue;
      const isGoal = idx === goal;
      if (!isPassable(map, next) || (!isGoal && (isBlocked?.(next) ?? false))) continue;
      visited.add(idx);
      parent.set(idx, current);
      if (isGoal) {
        return rebuildPath(map, parent, from, to);
      }
      queue.push(next);
    }
  }
  return null;
}

function rebuildPath(map: GameMap, parent: Map<number, Position>, from: Position, to: Position): Position[] {
  const path: Position[] = [];
  let cursor: Position = to;
  while (!samePosition(cursor, from)) {
    path.push(cursor);
    const prev = parent.get(tileIndex(map, cursor));
    if (!prev) {
      throw new Error('Path reconstruction failed');
    }
    cursor = prev;
  }
  return path.reverse();
}
