import { applyAction } from '../../src/core/GameEngine';
import type { GameState } from '../../src/core/GameState';
import type { EnemyKind } from '../../src/data/enemies';
import { arena, corridor, type EnemySpec } from './arena';
import { withPlayer, type PlayerPatch } from './loadout';

/** One enemy of `kind` at x = 1 next to the player at x = 2; one point of health, so a single hit defeats it. */
export function oneHitDuel(kind: EnemyKind, patch: PlayerPatch = {}): GameState {
  const state = arena(corridor(6), { player: { x: 2, y: 1 }, enemies: [{ kind, position: { x: 1, y: 1 }, hp: 1, maxHp: 1 }] });
  return withPlayer(state, patch);
}

/** The same duel with a tough enemy that survives hits. */
export function toughDuel(kind: EnemyKind, patch: PlayerPatch = {}, enemy: Partial<EnemySpec> = {}): GameState {
  const state = arena(corridor(6), {
    player: { x: 2, y: 1 },
    enemies: [{ kind, position: { x: 1, y: 1 }, hp: 900, maxHp: 900, ...enemy }],
  });
  return withPlayer(state, patch);
}

export const attackEnemy = (state: GameState, targetId = 1): GameState => applyAction(state, { type: 'attack', targetId });
