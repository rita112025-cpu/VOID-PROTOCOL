import { createNewGame } from '../../src/core/GameEngine';
import type { GameState } from '../../src/core/GameState';
import type { Position } from '../../src/core/geometry';
import type { EnemyKind } from '../../src/data/enemies';
import { createEnemy, type Enemy } from '../../src/entities/Enemy';
import { validateGameState } from '../../src/systems/SaveSchema';
import { mapWithRooms } from './asciiMap';

export interface EnemySpec extends Partial<Omit<Enemy, 'kind' | 'position'>> {
  kind: EnemyKind;
  position: Position;
}

export interface ArenaOptions {
  player: Position;
  enemies: EnemySpec[];
  /** Player health; maxHp stays 30. */
  hp?: number;
  maxHp?: number;
}

/**
 * A valid game state on a hand-drawn map ('#' wall, '.' floor, 'E' exit).
 * Enemy ids default to 1, 2, 3… in the order given; `createEnemy` supplies the
 * rest, and any other field can be overridden per enemy. Throws if the result
 * would not be a valid, savable state, so a mistake in a test fails loudly.
 */
export function arena(rows: string[], options: ArenaOptions): GameState {
  const base = createNewGame('arena');
  const map = mapWithRooms(rows, [{ x: 1, y: 1, w: 1, h: 1, type: 'start' }]);
  const enemies = options.enemies.map(({ kind, position, ...overrides }, index) => ({
    ...createEnemy(kind, overrides.id ?? index + 1, position),
    ...overrides,
  }));
  const maxHp = options.maxHp ?? base.player.stats.maxHp;
  const state: GameState = {
    ...base,
    map,
    player: {
      ...base.player,
      position: { ...options.player },
      stats: { ...base.player.stats, maxHp, hp: options.hp ?? maxHp },
    },
    enemies,
    nextEnemyId: Math.max(0, ...enemies.map((e) => e.id)) + 1,
  };
  const problem = validateGameState(JSON.parse(JSON.stringify(state)));
  if (problem) throw new Error(`arena() built an invalid state: ${problem}`);
  return state;
}

export function enemyById(state: GameState, id: number): Enemy {
  const enemy = state.enemies.find((e) => e.id === id);
  if (!enemy) throw new Error(`no enemy ${id}`);
  return enemy;
}

/** A single-row corridor map of the given length (walls at both ends): x = 1..length. */
export function corridor(length: number): string[] {
  const wall = '#'.repeat(length + 2);
  return [wall, `#${'.'.repeat(length)}#`, wall];
}
