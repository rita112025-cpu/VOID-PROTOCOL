import { appendLog, type GameState } from '../core/GameState';
import type { Position } from '../core/geometry';
import { createEnemy, type Enemy } from '../entities/Enemy';
import { getRoom, getTile, roomCenter, roomContains, tileIndex, type GameMap } from './GameMap';
import { distanceField, findPath } from './Pathfinding';

/** Log line for a floor that has no free corridor tile for its Guardian. */
export const NO_GUARDIAN_MESSAGE = '這一層沒有 Elite Guardian。';

/** A corridor tile: floor, outside every room. */
function isCorridor(map: GameMap, pos: Position): boolean {
  return getTile(map, pos) === 'floor' && !map.rooms.some((room) => roomContains(room, pos));
}

/**
 * The tile just outside the boss room on the shortest way from the start room's
 * centre to the boss room's centre. Only walls block that way (never units), so
 * the doorway depends on the map alone. Null when there is no way in.
 * Known limit: a boss room with several entrances is guarded at this one only.
 */
export function bossDoorway(map: GameMap): Position | null {
  const start = roomCenter(getRoom(map, map.startRoomId));
  const boss = getRoom(map, map.bossRoomId);
  const path = findPath(map, start, roomCenter(boss));
  if (path === null) return null;
  const walk = [start, ...path];
  const entry = walk.findIndex((pos) => roomContains(boss, pos));
  return entry > 0 ? walk[entry - 1]! : null;
}

/**
 * Where the floor's Guardian stands: the free corridor tile nearest to the boss
 * room's doorway (walking distance; the doorway itself when it is free), ties
 * broken by smaller y, then smaller x. A tile is free when neither the player
 * nor an enemy stands on it. Null when there is none. Uses no randomness.
 */
export function guardianTile(map: GameMap, taken: readonly Position[]): Position | null {
  const doorway = bossDoorway(map);
  if (doorway === null) return null;
  const occupied = new Set(taken.map((pos) => tileIndex(map, pos)));
  const dist = distanceField(map, doorway);
  let best: { pos: Position; d: number } | null = null;
  for (let y = 0; y < map.height; y++) {
    for (let x = 0; x < map.width; x++) {
      const pos = { x, y };
      const d = dist[tileIndex(map, pos)]!;
      if (d < 0 || occupied.has(tileIndex(map, pos)) || !isCorridor(map, pos)) continue;
      // Row by row, left to right: only a strictly smaller distance wins, so a tie keeps the smaller y, then x.
      if (best === null || d < best.d) best = { pos, d };
    }
  }
  return best?.pos ?? null;
}

export interface GuardianPlacement {
  enemies: Enemy[];
  nextEnemyId: number;
  placed: boolean;
}

/**
 * A floor's last setup step (startRun and enterFloor): its Guardian beside the
 * boss room, or, when there is no free corridor tile, one log line instead.
 */
export function addFloorGuardian(state: GameState): GameState {
  const { enemies, nextEnemyId, placed } = placeGuardian(state.map, state.player.position, state.enemies, state.nextEnemyId);
  if (!placed) return { ...state, log: appendLog(state, NO_GUARDIAN_MESSAGE) };
  return { ...state, enemies, nextEnemyId };
}

/** Adds the floor's Guardian after the ordinary enemies (so their ids stay as they were), when it has a tile. */
export function placeGuardian(map: GameMap, playerStart: Position, enemies: readonly Enemy[], nextEnemyId: number): GuardianPlacement {
  const tile = guardianTile(map, [playerStart, ...enemies.map((enemy) => enemy.position)]);
  if (tile === null) return { enemies: [...enemies], nextEnemyId, placed: false };
  return { enemies: [...enemies, createEnemy('guardian', nextEnemyId, tile)], nextEnemyId: nextEnemyId + 1, placed: true };
}
