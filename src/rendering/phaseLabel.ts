import type { GameState } from '../core/GameState';
import type { Position } from '../core/geometry';

/**
 * Where the boss's phase label goes: above its tile, or below when a figure
 * stands under the label above (it is three tiles wide) and nobody does below.
 */
export function phaseLabelSide(state: GameState, boss: Position): 'above' | 'below' {
  const figures = [state.player.position, ...state.enemies.map((enemy) => enemy.position)];
  const occupied = (y: number): boolean => figures.some((pos) => pos.y === y && Math.abs(pos.x - boss.x) <= 1);
  return occupied(boss.y - 1) && !occupied(boss.y + 1) ? 'below' : 'above';
}
