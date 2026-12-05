import type { GameState } from '../core/GameState';
import { manhattan, samePosition, type Position } from '../core/geometry';
import type { Enemy } from '../entities/Enemy';
import { effectiveStats } from '../systems/StatsSystem';
import { hasLineOfSight } from '../world/LineOfSight';

/** The enemy standing on `pos`, if any. */
export function enemyAt(state: GameState, pos: Position): Enemy | undefined {
  return state.enemies.find((enemy) => samePosition(enemy.position, pos));
}

/**
 * Why the player's current attack cannot reach `enemy`, or null when it can:
 * 'range' = further away than the weapon reaches, 'sight' = a ranged weapon
 * with a wall in the way. Distance and view only; attacks and energy left are
 * checked by the engine.
 */
export function reachProblem(state: GameState, enemy: Enemy): 'range' | 'sight' | null {
  const { range, needsLineOfSight } = effectiveStats(state.player);
  if (manhattan(state.player.position, enemy.position) > range) return 'range';
  if (needsLineOfSight && !hasLineOfSight(state.map, state.player.position, enemy.position)) return 'sight';
  return null;
}

/** Whether the player's attack (bare hands or the equipped weapon) can reach `enemy` right now. */
export function enemyIsInRange(state: GameState, enemy: Enemy): boolean {
  return reachProblem(state, enemy) === null;
}

/**
 * The enemy the "attack nearest" key should hit: the closest one in reach,
 * the lowest id among equals, or null when nothing is in reach.
 */
export function nearestTarget(state: GameState): number | null {
  let best: Enemy | null = null;
  let bestDistance = Infinity;
  for (const enemy of state.enemies) {
    if (reachProblem(state, enemy) !== null) continue;
    const distance = manhattan(state.player.position, enemy.position);
    if (distance < bestDistance || (distance === bestDistance && best !== null && enemy.id < best.id)) {
      best = enemy;
      bestDistance = distance;
    }
  }
  return best === null ? null : best.id;
}
