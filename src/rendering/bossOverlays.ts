import { BOSS_BLAST_INNER_RANGE, BOSS_BLAST_OUTER_RANGE } from '../combat/CombatEngine';
import type { GameState } from '../core/GameState';
import { manhattan, type Position } from '../core/geometry';
import { getTile } from '../world/GameMap';
import { hasLineOfSight } from '../world/LineOfSight';

/** Everything the map draws for the boss fight, derived from the state alone. */
export interface BossOverlay {
  position: Position;
  phase: 1 | 2 | 3;
  hp: number;
  maxHp: number;
  dormant: boolean;
  /** Tiles locked by the phase 1 and 2 cross, or null when nothing is locked. */
  telegraph: Position[] | null;
  /** A summoned drone is alive, so the boss takes halved damage. */
  shielded: boolean;
  /** Phase 3 overload countdown. */
  overloadTimer: number;
  /**
   * Blast rings, only while phase 3 and the countdown is at 1: the inner ring
   * (distance 2 or less, no line of sight needed) and the outer ring (distance
   * 3 to 6, only tiles the boss can see).
   */
  blast: { inner: Position[]; outer: Position[] } | null;
}

/** The boss overlay, or null when no boss is on the map. */
export function bossOverlay(state: GameState): BossOverlay | null {
  if (state.boss === null || state.bossEncounter !== 'spawned') return null;
  const overseer = state.enemies.find((enemy) => enemy.id === state.boss!.enemyId);
  if (overseer === undefined) return null;
  const shielded = state.enemies.some((enemy) => enemy.summoned);
  const blast =
    state.boss.phase === 3 && state.boss.overloadTimer === 1
      ? blastRings(state, overseer.position)
      : null;
  return {
    position: overseer.position,
    phase: state.boss.phase,
    hp: overseer.hp,
    maxHp: overseer.maxHp,
    dormant: state.boss.dormant,
    telegraph: state.boss.telegraph,
    shielded,
    overloadTimer: state.boss.overloadTimer,
    blast,
  };
}

function blastRings(state: GameState, bossPosition: Position): { inner: Position[]; outer: Position[] } {
  const inner: Position[] = [];
  const outer: Position[] = [];
  for (let y = 0; y < state.map.height; y++) {
    for (let x = 0; x < state.map.width; x++) {
      const position = { x, y };
      if (getTile(state.map, position) === 'wall') continue;
      const distance = manhattan(bossPosition, position);
      if (distance <= BOSS_BLAST_INNER_RANGE) inner.push(position);
      else if (distance <= BOSS_BLAST_OUTER_RANGE && hasLineOfSight(state.map, bossPosition, position)) {
        outer.push(position);
      }
    }
  }
  return { inner, outer };
}
