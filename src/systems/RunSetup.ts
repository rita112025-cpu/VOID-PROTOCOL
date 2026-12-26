import type { GameState } from '../core/GameState';
import { DIFFICULTY_DEFS, DIFFICULTY_IDS, PERK_DEFS, PERK_IDS, type DifficultyId, type PerkId, type RunSetup } from '../data/runSetup';

export function isDifficultyId(value: unknown): value is DifficultyId {
  return (DIFFICULTY_IDS as readonly unknown[]).includes(value);
}

export function isPerkOrNull(value: unknown): value is PerkId | null {
  return value === null || (PERK_IDS as readonly unknown[]).includes(value);
}

/**
 * Applies the chosen difficulty and perk to a run that has just been started
 * by `startRun`, which itself knows nothing about them. Uses no randomness, so
 * the same seed and setup always give the same opening. The standard setup
 * returns the very same state.
 */
export function applyRunSetup(state: GameState, setup: Readonly<RunSetup>): GameState {
  if (setup.difficulty === 'standard' && setup.perk === null) return state;
  const difficulty = DIFFICULTY_DEFS[setup.difficulty];
  const perk = setup.perk === null ? null : PERK_DEFS[setup.perk];
  const { player } = state;
  return {
    ...state,
    enemies: state.enemies.map((enemy) => {
      const maxHp = Math.ceil(enemy.maxHp * difficulty.enemyHpMultiplier);
      return { ...enemy, hp: maxHp, maxHp };
    }),
    player: {
      ...player,
      stats: { ...player.stats, oxygen: difficulty.startingOxygen, energy: perk?.startingEnergy ?? player.stats.energy },
      skills: perk === null ? player.skills : [{ id: perk.skill, level: 1 }],
    },
  };
}
