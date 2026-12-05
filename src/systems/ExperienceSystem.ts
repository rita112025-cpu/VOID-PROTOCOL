import type { GameState } from '../core/GameState';
import { LEVEL_UP_ATTACK, LEVEL_UP_ATTACK_AT, LEVEL_UP_MAX_HP, MAX_LEVEL, XP_TO_NEXT } from '../data/balance';
import { skillLevelsLeft, withNextOffer } from './SkillOffer';

/** Experience needed to leave `level` (Infinity at and above the level cap: no more levels to gain). */
export function xpToNext(level: number): number {
  if (level >= MAX_LEVEL) return Infinity;
  return XP_TO_NEXT[level - 1] ?? Infinity;
}

export interface ExperienceGain {
  state: GameState;
  /** The level reached when this gain led to level-ups, else null. */
  newLevel: number | null;
}

/**
 * Adds experience (which counts within the current level). Whenever it reaches
 * the threshold the player levels up, carrying the rest over, as many times as
 * it takes: a save whose experience is above the threshold simply catches up.
 * Each level gives more max HP (and as much healing), extra attack at certain
 * levels, and one skill pick (never more picks than skill levels still left to
 * learn). A player at or above the level cap (a save may hold any level up to
 * 99) gains nothing: level and experience stay as they are.
 * Uses no randomness and never mutates `state`.
 */
export function grantExperience(state: GameState, xp: number): ExperienceGain {
  const { stats } = state.player;
  if (stats.level >= MAX_LEVEL) return { state, newLevel: null };

  let { level, experience, maxHp, hp, attack } = stats;
  let picks = state.player.skillPicks;
  const pickCap = skillLevelsLeft(state.player.skills);
  experience += xp;
  const startLevel = level;
  while (level < MAX_LEVEL && experience >= xpToNext(level)) {
    experience -= xpToNext(level);
    level += 1;
    maxHp += LEVEL_UP_MAX_HP;
    hp = Math.min(maxHp, hp + LEVEL_UP_MAX_HP);
    if (LEVEL_UP_ATTACK_AT.includes(level)) attack += LEVEL_UP_ATTACK;
    picks = Math.min(picks + 1, pickCap);
  }
  if (level === startLevel) {
    return { state: { ...state, player: { ...state.player, stats: { ...stats, experience } } }, newLevel: null };
  }
  const leveled: GameState = {
    ...state,
    player: { ...state.player, stats: { ...stats, level, experience, maxHp, hp, attack }, skillPicks: picks },
  };
  return { state: withNextOffer(leveled), newLevel: level };
}
