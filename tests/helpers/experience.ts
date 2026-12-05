import { LEVEL_UP_ATTACK, LEVEL_UP_ATTACK_AT, LEVEL_UP_MAX_HP, MAX_LEVEL, XP_TO_NEXT } from '../../src/data/balance';

export interface Progress {
  level: number;
  experience: number;
  /** Levels gained. */
  gained: number;
  /** Max HP added by the levels gained. */
  maxHpBonus: number;
  /** Attack added by the levels gained. */
  attackBonus: number;
}

/**
 * What adding `xp` to (`level`, `experience`) should give, worked out from the
 * balance tables the same way the rules describe it, so tests keep holding when
 * the thresholds are retuned.
 */
export function progressAfter(level: number, experience: number, xp: number): Progress {
  if (level >= MAX_LEVEL) return { level, experience, gained: 0, maxHpBonus: 0, attackBonus: 0 };
  let current = level;
  let rest = experience + xp;
  let attackBonus = 0;
  while (current < MAX_LEVEL && rest >= XP_TO_NEXT[current - 1]!) {
    rest -= XP_TO_NEXT[current - 1]!;
    current += 1;
    if (LEVEL_UP_ATTACK_AT.includes(current)) attackBonus += LEVEL_UP_ATTACK;
  }
  const gained = current - level;
  return { level: current, experience: rest, gained, maxHpBonus: gained * LEVEL_UP_MAX_HP, attackBonus };
}
