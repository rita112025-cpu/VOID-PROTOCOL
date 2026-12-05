import type { Position } from '../core/geometry';
import { isPassable, type GameMap } from './GameMap';

/**
 * Integer Bresenham line from `a` to `b`, both ends included. Consecutive tiles
 * differ by at most 1 on each axis.
 */
export function bresenhamLine(a: Position, b: Position): Position[] {
  const points: Position[] = [];
  const dx = Math.abs(b.x - a.x);
  const dy = Math.abs(b.y - a.y);
  const sx = a.x < b.x ? 1 : -1;
  const sy = a.y < b.y ? 1 : -1;
  let err = dx - dy;
  let x = a.x;
  let y = a.y;
  for (;;) {
    points.push({ x, y });
    if (x === b.x && y === b.y) return points;
    const doubled = 2 * err;
    if (doubled > -dy) {
      err -= dy;
      x += sx;
    }
    if (doubled < dx) {
      err += dx;
      y += sy;
    }
  }
}

function isWall(map: GameMap, pos: Position): boolean {
  return !isPassable(map, pos);
}

/** One direction of the check; see `hasLineOfSight`. */
function isClear(map: GameMap, from: Position, to: Position): boolean {
  const line = bresenhamLine(from, to);
  for (let i = 1; i < line.length; i++) {
    const prev = line[i - 1] as Position;
    const cur = line[i] as Position;
    // The end tiles are where the two units stand; only tiles in between can block.
    if (i < line.length - 1 && isWall(map, cur)) return false;
    // A diagonal step squeezes between two tiles; if both are walls the gap is shut.
    if (prev.x !== cur.x && prev.y !== cur.y && isWall(map, { x: cur.x, y: prev.y }) && isWall(map, { x: prev.x, y: cur.y })) {
      return false;
    }
  }
  return true;
}

/**
 * Whether `a` and `b` can see each other. Walls (and anything outside the map)
 * on the Bresenham line between them block the view, and so does a diagonal
 * step whose two side tiles are both walls: units move in four directions, so
 * a gap nobody can walk through is no gap for ranged attacks either.
 * Symmetric: the view counts as clear if either direction of the line is clear.
 */
export function hasLineOfSight(map: GameMap, a: Position, b: Position): boolean {
  return isClear(map, a, b) || isClear(map, b, a);
}
