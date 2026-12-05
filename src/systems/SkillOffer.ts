import type { GameState } from '../core/GameState';
import { RandomGenerator } from '../core/RandomGenerator';
import { MAX_SKILL_LEVEL, SKILL_IDS, type SkillId } from '../data/skills';
import type { LearnedSkill } from '../entities/Player';

/** How many skills a level-up offers at most. */
export const OFFER_SIZE = 3;

/** Skill levels still to be learned across all skills; no more picks than this can ever be pending. */
export function skillLevelsLeft(skills: readonly LearnedSkill[]): number {
  const learned = skills.reduce((sum, skill) => sum + skill.level, 0);
  return SKILL_IDS.length * MAX_SKILL_LEVEL - learned;
}

/**
 * Seed of the stream that picks which skills a level-up offers. It depends only
 * on the run seed and on what is already learned (how many skills and their total
 * levels), never on the run's `rngState`: a level-up comes from a kill, and a kill
 * must not move the run's random numbers.
 */
export function skillOfferSeed(seed: string, skills: readonly LearnedSkill[]): string {
  const total = skills.reduce((sum, skill) => sum + skill.level, 0);
  return `${seed}:skills:${skills.length}:${total}`;
}

/**
 * The skills a level-up offers: up to OFFER_SIZE of those not yet at the maximum
 * level (new ones to learn and learned ones to upgrade), in table order. With
 * OFFER_SIZE or fewer candidates, all of them. The same learned skills always
 * give the same offer.
 */
export function offerSkills(seed: string, skills: readonly LearnedSkill[]): SkillId[] {
  const levelOf = (id: SkillId) => skills.find((skill) => skill.id === id)?.level ?? 0;
  const candidates = SKILL_IDS.filter((id) => levelOf(id) < MAX_SKILL_LEVEL);
  if (candidates.length <= OFFER_SIZE) return [...candidates];
  const rng = new RandomGenerator(skillOfferSeed(seed, skills));
  const pool = [...candidates];
  const chosen = new Set<SkillId>();
  while (chosen.size < OFFER_SIZE) {
    const [picked] = pool.splice(rng.int(0, pool.length - 1), 1);
    chosen.add(picked as SkillId);
  }
  return candidates.filter((id) => chosen.has(id));
}

/**
 * If the player has skill picks waiting and no offer on the table, puts the next
 * offer there. With nothing left to learn the pending picks are dropped.
 */
export function withNextOffer(state: GameState): GameState {
  const { player } = state;
  if (player.skillPicks <= 0 || player.skillOffer !== null) return state;
  const offer = offerSkills(state.seed, player.skills);
  if (offer.length === 0) return { ...state, player: { ...player, skillPicks: 0 } };
  return { ...state, player: { ...player, skillOffer: offer } };
}
