import { appendLog, type GameState } from '../core/GameState';
import { manhattan, type Position } from '../core/geometry';
import { createEnemy, type Enemy } from '../entities/Enemy';
import { getRoom, getTile, roomCenter, roomContains, tileIndex, type GameMap } from './GameMap';

/** Log line when the deferred boss cannot appear because its room has no free tile. */
export const NO_BOSS_TILE_MESSAGE = 'Boss 房沒有空位，CORE OVERSEER 這回合無法出現。';
/** Log line when the deferred boss appears. */
export const BOSS_APPEARS_MESSAGE = 'CORE OVERSEER 出現了。';

/** A floor tile of the boss room that is not the exit and has nobody standing on it. */
function isFreeBossTile(map: GameMap, pos: Position, occupied: ReadonlySet<number>): boolean {
  return getTile(map, pos) === 'floor' && !occupied.has(tileIndex(map, pos));
}

/**
 * Where the boss stands: the boss room's centre, or the free floor tile of the
 * room nearest to it (Manhattan distance; ties go to the smaller y, then the
 * smaller x). Never the exit tile. Null when the room has no free tile. Uses
 * no randomness. (docs/PHASE4_PLAN.md 4.1)
 */
export function bossSpawnTile(map: GameMap, taken: readonly Position[]): Position | null {
  const room = getRoom(map, map.bossRoomId);
  const center = roomCenter(room);
  const occupied = new Set(taken.map((pos) => tileIndex(map, pos)));
  let best: { pos: Position; d: number } | null = null;
  for (let y = room.y; y < room.y + room.h; y++) {
    for (let x = room.x; x < room.x + room.w; x++) {
      const pos = { x, y };
      if (!isFreeBossTile(map, pos, occupied)) continue;
      const d = manhattan(pos, center);
      // Row by row, left to right: only a strictly smaller distance wins, so a tie keeps the smaller y, then x.
      if (best === null || d < best.d) best = { pos, d };
    }
  }
  return best?.pos ?? null;
}

export interface BossPlacement {
  enemies: Enemy[];
  nextEnemyId: number;
  /** Id of the placed overseer, or null when the boss room has no free tile. */
  enemyId: number | null;
}

/**
 * Places the overseer after the enemies already on the floor (so their ids stay
 * as they were), on the boss room's centre or the nearest free tile.
 */
export function placeBoss(map: GameMap, playerStart: Position, enemies: readonly Enemy[], nextEnemyId: number): BossPlacement {
  const tile = bossSpawnTile(map, [playerStart, ...enemies.map((enemy) => enemy.position)]);
  if (tile === null) return { enemies: [...enemies], nextEnemyId, enemyId: null };
  return { enemies: [...enemies, createEnemy('overseer', nextEnemyId, tile)], nextEnemyId: nextEnemyId + 1, enemyId: nextEnemyId };
}

/**
 * A run's boss: on the map from the start, dormant until the player comes close
 * (docs/PHASE4_PLAN.md 4.1). On a generated map the boss room always has a free
 * tile (rooms are at least 5x4 and nothing else is placed there), so the
 * no-tile case leaves the floor boss-less rather than crashing.
 */
export function addFloorBoss(state: GameState): GameState {
  const { enemies, nextEnemyId, enemyId } = placeBoss(state.map, state.player.position, state.enemies, state.nextEnemyId);
  if (enemyId === null) return state;
  return {
    ...state,
    enemies,
    nextEnemyId,
    bossEncounter: 'spawned',
    boss: { enemyId, phase: 1, telegraph: null, summonTimer: 0, overloadTimer: 0, dormant: true },
  };
}

/**
 * The deferred boss of a v3 save: at the end of a turn, when the player stands
 * in the boss room and the boss is still 'pending', it appears at once, already
 * awake (no dormant phase). When the room has no free tile this turn, one log
 * line is written for that reason and the spawn is retried next turn.
 * (docs/PHASE4_PLAN.md 4.1)
 */
export function maybeSpawnDeferredBoss(state: GameState): GameState {
  if (state.bossEncounter !== 'pending') return state;
  const room = getRoom(state.map, state.map.bossRoomId);
  if (!roomContains(room, state.player.position)) return state;
  const { enemies, nextEnemyId, enemyId } = placeBoss(state.map, state.player.position, state.enemies, state.nextEnemyId);
  if (enemyId === null) {
    // The same reason is only ever written once.
    if (state.log.some((entry) => entry.message === NO_BOSS_TILE_MESSAGE)) return state;
    return { ...state, log: appendLog(state, NO_BOSS_TILE_MESSAGE) };
  }
  const next: GameState = {
    ...state,
    enemies,
    nextEnemyId,
    bossEncounter: 'spawned',
    boss: { enemyId, phase: 1, telegraph: null, summonTimer: 0, overloadTimer: 0, dormant: false },
  };
  return { ...next, log: appendLog(next, BOSS_APPEARS_MESSAGE) };
}
