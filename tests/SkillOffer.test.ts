import { describe, expect, it } from 'vitest';
import { createNewGame } from '../src/core/GameEngine';
import { MAX_SKILL_LEVEL, SKILL_IDS, type SkillId } from '../src/data/skills';
import type { LearnedSkill } from '../src/entities/Player';
import { OFFER_SIZE, offerSkills, skillLevelsLeft, skillOfferSeed, withNextOffer } from '../src/systems/SkillOffer';
import { SPEC_SEEDS } from './fixtures/seeds';
import { withPlayer } from './helpers/loadout';

const learned = (...entries: Array<[SkillId, number]>): LearnedSkill[] => entries.map(([id, level]) => ({ id, level }));

describe('offerSkills', () => {
  it('offers OFFER_SIZE different skills, in table order, all from the table', () => {
    for (const seed of SPEC_SEEDS) {
      const offer = offerSkills(seed, []);
      expect(offer, seed).toHaveLength(OFFER_SIZE);
      expect(new Set(offer).size, seed).toBe(OFFER_SIZE);
      const positions = offer.map((id) => SKILL_IDS.indexOf(id));
      expect(positions, seed).toEqual([...positions].sort((a, b) => a - b));
      expect(positions.every((p) => p >= 0)).toBe(true);
    }
  });

  it('is the same every time for the same seed and learned skills', () => {
    const skills = learned(['tough-hide', 1]);
    expect(offerSkills('same', skills)).toEqual(offerSkills('same', skills));
  });

  it('varies with the seed, and every skill turns up across seeds', () => {
    const offers = SPEC_SEEDS.map((seed) => offerSkills(seed, []));
    expect(new Set(offers.map((o) => o.join())).size).toBeGreaterThan(3);
    expect(new Set(offers.flat()).size).toBe(SKILL_IDS.length);
  });

  it('depends on what is already learned (its own stream, named by the learned skills)', () => {
    expect(skillOfferSeed('abc', [])).toBe('abc:skills:0:0');
    expect(skillOfferSeed('abc', learned(['tough-hide', 2], ['pulse-wave', 1]))).toBe('abc:skills:2:3');
    const differing = SPEC_SEEDS.filter((seed) => offerSkills(seed, []).join() !== offerSkills(seed, learned(['tough-hide', 1])).join());
    expect(differing.length).toBeGreaterThan(0);
  });

  it('never offers a skill that is at the maximum level, and may offer a learned one to upgrade', () => {
    const skills = learned(['power-strike', MAX_SKILL_LEVEL], ['pulse-wave', MAX_SKILL_LEVEL]);
    for (const seed of SPEC_SEEDS) {
      const offer = offerSkills(seed, skills);
      expect(offer).not.toContain('power-strike');
      expect(offer).not.toContain('pulse-wave');
    }
    const upgrade = SPEC_SEEDS.map((seed) => offerSkills(seed, learned(['tough-hide', 1])));
    expect(upgrade.some((offer) => offer.includes('tough-hide'))).toBe(true);
  });

  it('offers everything left when no more than OFFER_SIZE skills can still grow', () => {
    const skills = learned(['power-strike', MAX_SKILL_LEVEL], ['pulse-wave', MAX_SKILL_LEVEL]);
    expect(offerSkills('few', skills)).toEqual(['emergency-repair', 'tough-hide', 'lung-capacity']);
    const nearlyAll = learned(['power-strike', 3], ['pulse-wave', 3], ['emergency-repair', 3], ['tough-hide', 3]);
    expect(offerSkills('one', nearlyAll)).toEqual(['lung-capacity']);
    expect(offerSkills('none', SKILL_IDS.map((id) => ({ id, level: MAX_SKILL_LEVEL })))).toEqual([]);
  });
});

describe('skillLevelsLeft', () => {
  it('is all levels of all skills minus what is learned', () => {
    expect(skillLevelsLeft([])).toBe(SKILL_IDS.length * MAX_SKILL_LEVEL);
    expect(skillLevelsLeft(learned(['tough-hide', 2], ['pulse-wave', 3]))).toBe(SKILL_IDS.length * MAX_SKILL_LEVEL - 5);
  });
});

describe('withNextOffer', () => {
  const base = () => createNewGame('next-offer');

  it('puts an offer on the table when picks are waiting and nothing is offered', () => {
    const next = withNextOffer(withPlayer(base(), { skillPicks: 1 }));
    expect(next.player.skillOffer).toEqual(offerSkills('next-offer', []));
    expect(next.player.skillPicks).toBe(1);
  });

  it('changes nothing with no picks, or when an offer is already there', () => {
    const none = base();
    expect(withNextOffer(none)).toBe(none);
    const pending = withPlayer(base(), { skillPicks: 2, skillOffer: ['tough-hide'] });
    expect(withNextOffer(pending)).toBe(pending);
  });

  it('with nothing left to learn it drops the waiting picks instead of offering nothing', () => {
    const skills = SKILL_IDS.map((id) => ({ id, level: MAX_SKILL_LEVEL }));
    const next = withNextOffer(withPlayer(base(), { skills, skillPicks: 3 }));
    expect(next.player.skillOffer).toBeNull();
    expect(next.player.skillPicks).toBe(0);
  });

  it('does not touch the run random generator', () => {
    const state = withPlayer(base(), { skillPicks: 1 });
    expect(withNextOffer(state).rngState).toBe(state.rngState);
  });
});
