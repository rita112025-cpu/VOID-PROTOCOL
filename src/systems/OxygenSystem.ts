import { appendLog, type GameState } from '../core/GameState';
import { OXYGEN_DRAIN_PER_TURN, SUFFOCATION_DAMAGE } from '../data/balance';
import { defeatPlayer } from './DefeatSystem';
import { effectiveStats } from './StatsSystem';

/**
 * The survival upkeep at the end of a turn, after the enemies have acted and
 * the player is still standing:
 *
 * 1. Oxygen drains by `OXYGEN_DRAIN_PER_TURN` (never below 0), unless a timed
 *    effect stops it or the Oxygen Efficiency chip skips this turn (it drains
 *    only on turns 1, 3, 5… for a chip that drains every 2nd turn).
 * 2. With oxygen at 0 the player suffocates (unless a Rebreather is running; when it ends, suffocation resumes if oxygen is still 0): `SUFFOCATION_DAMAGE` HP per turn,
 *    ignoring defense and shields. If that empties HP the run is lost
 *    ('suffocation') and nothing below happens.
 * 3. Energy regenerates by the equipment's amount, up to the maximum.
 * 4. Timed effects count down by one; an effect reaching 0 ends.
 *
 * Uses no randomness and never mutates `state`.
 */
export function survivalTick(state: GameState): GameState {
  let current = state;
  const effective = effectiveStats(current.player);
  const { stats } = current.player;

  // 1. oxygen
  const skipsThisTurn = effective.oxygenFree || (current.turn - 1) % effective.oxygenDrainEvery !== 0;
  if (!skipsThisTurn && stats.oxygen > 0) {
    const oxygen = Math.max(0, stats.oxygen - OXYGEN_DRAIN_PER_TURN);
    current = { ...current, player: { ...current.player, stats: { ...current.player.stats, oxygen } } };
    if (oxygen === 0) current = { ...current, log: appendLog(current, '氧氣耗盡！你開始窒息。') };
  }

  // 2. suffocation
  if (current.player.stats.oxygen === 0 && !effective.oxygenFree) {
    const hp = Math.max(0, current.player.stats.hp - SUFFOCATION_DAMAGE);
    current = { ...current, player: { ...current.player, stats: { ...current.player.stats, hp } } };
    current = { ...current, log: appendLog(current, `你因缺氧受到 ${SUFFOCATION_DAMAGE} 點傷害（HP ${hp}/${current.player.stats.maxHp}）。`) };
    if (hp === 0) return defeatPlayer(current, 'suffocation');
  }

  // 3. energy
  if (effective.energyRegen > 0) {
    const { energy, maxEnergy } = current.player.stats;
    const regained = Math.min(maxEnergy, energy + effective.energyRegen);
    if (regained !== energy) {
      current = { ...current, player: { ...current.player, stats: { ...current.player.stats, energy: regained } } };
    }
  }

  // 4. effects
  if (current.player.effects.length > 0) {
    const effects = current.player.effects
      .map((effect) => ({ ...effect, turnsLeft: effect.turnsLeft - 1 }))
      .filter((effect) => effect.turnsLeft > 0);
    if (effects.length < current.player.effects.length) current = { ...current, log: appendLog(current, '效果結束了。') };
    current = { ...current, player: { ...current.player, effects } };
  }
  return current;
}
