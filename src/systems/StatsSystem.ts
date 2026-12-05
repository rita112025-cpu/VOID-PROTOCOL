import { ARMOR_DEFS, CHIP_DEFS, WEAPON_DEFS } from '../data/weapons';
import { ATTACKS_PER_TURN, BASE_ATTACK_RANGE, type PlayerState } from '../entities/Player';

/** What the player's numbers really are right now: base stats plus equipment and timed effects. */
export interface EffectiveStats {
  attack: number;
  defense: number;
  /** Tiles the player may move per turn. */
  movement: number;
  /** Attack range (Manhattan distance). */
  range: number;
  needsLineOfSight: boolean;
  attacksPerTurn: number;
  /** Energy spent by each attack. */
  energyCostPerAttack: number;
  /** Percent chance of a critical hit. */
  critChance: number;
  energyRegen: number;
  /** Oxygen drains only every n-th turn. */
  oxygenDrainEvery: number;
  /** True while a timed effect stops oxygen from draining. */
  oxygenFree: boolean;
}

/**
 * Equipment and effects never rewrite `player.stats`; they are added here, on
 * the fly. Permanent bonuses (leveling, passive skills) are already part of
 * `stats`. With nothing equipped and no effect active, every value equals the
 * base value exactly. Pure: never mutates `player`.
 */
export function effectiveStats(player: PlayerState): EffectiveStats {
  const { stats, equipment } = player;
  const weapon = equipment.weapon === null ? null : WEAPON_DEFS[equipment.weapon];
  const armor = equipment.armor === null ? null : ARMOR_DEFS[equipment.armor];
  const chip = equipment.chip === null ? null : CHIP_DEFS[equipment.chip];

  const movementPenalty = armor?.movementPenalty ?? 0;
  return {
    attack: stats.attack + (weapon?.attackBonus ?? 0) + (chip?.attackBonus ?? 0),
    defense: stats.defense + (armor?.defenseBonus ?? 0),
    movement: movementPenalty > 0 ? Math.max(1, stats.movement - movementPenalty) : stats.movement,
    range: weapon?.range ?? BASE_ATTACK_RANGE,
    needsLineOfSight: weapon?.needsLineOfSight ?? false,
    attacksPerTurn: weapon?.attacksPerTurn ?? ATTACKS_PER_TURN,
    energyCostPerAttack: weapon?.energyCost ?? 0,
    critChance: chip?.critChance ?? 0,
    energyRegen: chip?.energyRegen ?? 0,
    oxygenDrainEvery: chip?.oxygenDrainEvery ?? 1,
    oxygenFree: player.effects.some((effect) => effect.kind === 'rebreather'),
  };
}
