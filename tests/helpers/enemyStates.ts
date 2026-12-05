import { createNewGame } from '../../src/core/GameEngine';
import type { GameState } from '../../src/core/GameState';
import type { Position } from '../../src/core/geometry';
import { ENEMY_KINDS, type EnemyKind } from '../../src/data/enemies';
import { createEnemy, type Enemy } from '../../src/entities/Enemy';
import { getRoom, getTile, type GameMap } from '../../src/world/GameMap';

/** Floor tiles of the start room, excluding the player's own tile, in reading order. */
export function startRoomFreeTiles(state: GameState): Position[] {
  const room = getRoom(state.map, state.map.startRoomId);
  const tiles: Position[] = [];
  for (let y = room.y; y < room.y + room.h; y++) {
    for (let x = room.x; x < room.x + room.w; x++) {
      const isPlayer = x === state.player.position.x && y === state.player.position.y;
      if (!isPlayer && getTile(state.map, { x, y }) === 'floor') tiles.push({ x, y });
    }
  }
  return tiles;
}

/** A valid mid-run state holding `count` idle enemies (cycling through the kinds) in the start room. */
export function stateWithEnemies(seed: string, count: number): GameState {
  const base = createNewGame(seed);
  const free = startRoomFreeTiles(base);
  const enemies: Enemy[] = Array.from({ length: count }, (_, i) =>
    createEnemy(ENEMY_KINDS[i % ENEMY_KINDS.length] as EnemyKind, i + 1, free[i * 3] as Position),
  );
  return { ...base, enemies, nextEnemyId: count + 1 };
}

export function findTile(map: GameMap, kind: 'wall' | 'exit'): Position {
  const index = map.tiles.indexOf(kind);
  if (index < 0) throw new Error(`no ${kind} tile on the map`);
  return { x: index % map.width, y: Math.floor(index / map.width) };
}
