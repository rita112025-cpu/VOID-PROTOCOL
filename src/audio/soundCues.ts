import { oxygenAlert, type OxygenAlert } from '../components/playerView';
import type { GameState } from '../core/GameState';
import { effectsBetween } from '../rendering/animation';

export type SoundCue =
  | 'attack'
  | 'hurt'
  | 'kill'
  | 'levelUp'
  | 'bossLock'
  | 'countdown4'
  | 'countdown3'
  | 'countdown2'
  | 'countdown1'
  | 'blast'
  | 'oxygenLow'
  | 'suffocating'
  | 'won'
  | 'lost';

/** More at once would only be noise. */
export const MAX_SOUNDS = 3;

const ALERT_RANK: Readonly<Record<OxygenAlert, number>> = { none: 0, low: 1, critical: 2 };
const COUNTDOWN: Readonly<Record<number, SoundCue>> = { 4: 'countdown4', 3: 'countdown3', 2: 'countdown2', 1: 'countdown1' };

/** The overload countdown shown on the map, or null while there is none. */
function countdownOf(state: GameState): number | null {
  return state.boss?.phase === 3 ? state.boss.overloadTimer : null;
}

/**
 * What the step from `before` to `after` sounds like: at most MAX_SOUNDS cues,
 * the most important first. Derived from the states alone, never from the log.
 */
export function cuesBetween(before: GameState, after: GameState): SoundCue[] {
  if (before === after || before.floor !== after.floor || before.seed !== after.seed) return [];
  // The end of the run speaks for everything that led to it.
  if (before.status === 'playing' && after.status !== 'playing') return [after.status];

  const effects = effectsBetween(before, after);
  const hits = effects?.hits ?? [];
  const standing = new Set(after.enemies.map((enemy) => enemy.id));
  const cues: SoundCue[] = [];
  if (hits.some((hit) => hit.figure !== 'player' && !standing.has(hit.figure))) cues.push('kill');
  if (after.player.stats.level > before.player.stats.level) cues.push('levelUp');
  if (hits.some((hit) => hit.figure === 'player')) cues.push('hurt');

  const countdown = countdownOf(after);
  if (effects !== null && effects.blast.length > 0) cues.push('blast');
  else if (effects?.lock === true) cues.push('bossLock');
  else if (countdown !== null && countdown !== countdownOf(before)) {
    const cue = COUNTDOWN[countdown];
    if (cue !== undefined) cues.push(cue);
  }

  const alert = oxygenAlert(after.player);
  if (ALERT_RANK[alert] > ALERT_RANK[oxygenAlert(before.player)]) cues.push(alert === 'critical' ? 'suffocating' : 'oxygenLow');
  if (hits.some((hit) => hit.figure !== 'player')) cues.push('attack');
  return cues.slice(0, MAX_SOUNDS);
}
