import type { GameState, LostReason } from '../core/GameState';
import type { PlayerState } from '../entities/Player';
import { effectiveStats } from '../systems/StatsSystem';

/** A number as shown in the status panel: the value in effect, and how it is made up. */
export interface ShownStat {
  value: number;
  base: number;
  bonus: number;
}

export interface PlayerSummary {
  attack: ShownStat;
  defense: ShownStat;
  movesLeft: number;
  movement: number;
  attacksLeft: number;
  attacksPerTurn: number;
  itemUsesLeft: number;
}

function shown(value: number, base: number): ShownStat {
  return { value, base, bonus: value - base };
}

/** The player's numbers as they really are this turn (equipment and effects included). */
export function playerSummary(player: PlayerState): PlayerSummary {
  const effective = effectiveStats(player);
  return {
    attack: shown(effective.attack, player.stats.attack),
    defense: shown(effective.defense, player.stats.defense),
    movesLeft: player.movesLeft,
    movement: effective.movement,
    attacksLeft: player.attacksLeft,
    attacksPerTurn: effective.attacksPerTurn,
    itemUsesLeft: player.itemUsesLeft,
  };
}

/** Oxygen at or below this share of the maximum is shown as low. */
export const LOW_OXYGEN_PERCENT = 25;

export type OxygenAlert = 'none' | 'low' | 'critical';

/**
 * 'critical' while the player is suffocating (no oxygen and no Rebreather running),
 * 'low' when the oxygen is at or below LOW_OXYGEN_PERCENT of the maximum (or at 0
 * with a Rebreather holding it off), otherwise 'none'.
 */
export function oxygenAlert(player: PlayerState): OxygenAlert {
  const { oxygen, maxOxygen } = player.stats;
  if (oxygen === 0 && !effectiveStats(player).oxygenFree) return 'critical';
  if (oxygen * 100 <= maxOxygen * LOW_OXYGEN_PERCENT) return 'low';
  return 'none';
}

export function oxygenWarning(player: PlayerState): string | null {
  const alert = oxygenAlert(player);
  if (alert === 'critical') return '氧氣耗盡！每回合都會受到窒息傷害。';
  if (alert === 'low') return '氧氣偏低，盡快找到氧氣罐。';
  return null;
}

const EFFECT_NAMES: Readonly<Record<string, string>> = { rebreather: '呼吸器' };

export function activeEffects(player: PlayerState): Array<{ label: string; turnsLeft: number }> {
  return player.effects.map((effect) => ({ label: EFFECT_NAMES[effect.kind] ?? effect.kind, turnsLeft: effect.turnsLeft }));
}

/** The title of the Game Over card, by what ended the run (D16). */
export function defeatTitle(reason: LostReason | null): string {
  if (reason === 'suffocation') return '你窒息了';
  if (reason === 'event') return '你在事件中喪命了';
  return '你被擊倒了';
}

/** What the victory card shows (docs/PHASE4_PLAN.md 6): the run just ended. */
export function winSummary(state: GameState): { turn: number; seed: string; level: number } {
  return { turn: state.turn, seed: state.seed, level: state.player.stats.level };
}
