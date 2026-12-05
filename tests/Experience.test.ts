import { describe, expect, it } from 'vitest';
import { applyAction } from '../src/core/GameEngine';
import type { GameState } from '../src/core/GameState';
import { LEVEL_UP_ATTACK, LEVEL_UP_ATTACK_AT, LEVEL_UP_MAX_HP, MAX_LEVEL, XP_TO_NEXT } from '../src/data/balance';
import { ENEMY_DEFS, ENEMY_KINDS } from '../src/data/enemies';
import { MAX_SKILL_LEVEL, SKILL_IDS } from '../src/data/skills';
import { xpToNext } from '../src/systems/ExperienceSystem';
import { skillLevelsLeft } from '../src/systems/SkillOffer';
import { progressAfter } from './helpers/experience';
import { attackEnemy, oneHitDuel } from './helpers/fighting';
import { expectSavable, viaJson } from './helpers/loadout';

const need = (level: number) => xpToNext(level);

describe('xpToNext', () => {
  it('follows the table below the level cap and is Infinity at and above it', () => {
    for (let level = 1; level < MAX_LEVEL; level++) expect(xpToNext(level)).toBe(XP_TO_NEXT[level - 1]);
    for (const level of [MAX_LEVEL, MAX_LEVEL + 1, 99]) expect(xpToNext(level)).toBe(Infinity);
  });
});

describe('a kill gives the enemy\'s experience', () => {
  it.each(ENEMY_KINDS)('%s', (kind) => {
    // Step 6b retuned the thresholds, so some kinds now level up with a single kill: the expected result is
    // worked out from the tables (was: every reward below the first threshold, level 1, no offer).
    const reward = ENEMY_DEFS[kind].xpReward;
    const expected = progressAfter(1, 0, reward);
    const next = attackEnemy(oneHitDuel(kind));
    expect(next.player.stats.experience).toBe(expected.experience);
    expect(next.player.stats.level).toBe(expected.level);
    expect(next.player.skillOffer !== null).toBe(expected.gained > 0);
    expectSavable(next);
  });

  it('the experience news is on the kill line, which stays one entry', () => {
    const state = oneHitDuel('drone');
    const next = attackEnemy(state);
    expect(next.log).toHaveLength(state.log.length + 1);
    const line = next.log.at(-1)!.message;
    expect(line).toContain('擊敗');
    expect(line).toContain(`獲得 ${ENEMY_DEFS.drone.xpReward} 點經驗`);
  });

  it('a hit that does not kill gives nothing', () => {
    const state = oneHitDuel('robot');
    const tough = { ...state, enemies: state.enemies.map((e) => ({ ...e, hp: 900, maxHp: 900 })) };
    expect(attackEnemy(tough).player.stats.experience).toBe(0);
  });
});

describe('levelling up', () => {
  const reward = ENEMY_DEFS.robot.xpReward;
  const killAt = (level: number, experience: number, extra: Parameters<typeof oneHitDuel>[1] = {}) =>
    attackEnemy(oneHitDuel('robot', { ...extra, stats: { level, experience, ...extra.stats } }));

  it('one point short does not level up; exactly enough does, and the rest carries over', () => {
    expect(killAt(1, need(1) - reward - 1).player.stats.level).toBe(1);
    const exact = killAt(1, need(1) - reward);
    expect(exact.player.stats.level).toBe(2);
    expect(exact.player.stats.experience).toBe(0);
    const over = killAt(1, need(1) - reward + 3);
    expect(over.player.stats.level).toBe(2);
    expect(over.player.stats.experience).toBe(3);
  });

  it('adds max HP and heals the same amount (never above the new maximum)', () => {
    const hurt = killAt(1, need(1) - reward, { stats: { hp: 10, maxHp: 30 } });
    expect(hurt.player.stats.maxHp).toBe(30 + LEVEL_UP_MAX_HP);
    expect(hurt.player.stats.hp).toBe(10 + LEVEL_UP_MAX_HP);
    const healthy = killAt(1, need(1) - reward, { stats: { hp: 30, maxHp: 30 } });
    expect(healthy.player.stats.hp).toBe(healthy.player.stats.maxHp);
  });

  it('adds attack only when reaching the levels listed for it', () => {
    for (let level = 1; level < MAX_LEVEL; level++) {
      const before = oneHitDuel('robot').player.stats.attack;
      const after = killAt(level, need(level) - reward).player.stats.attack;
      const reached = level + 1;
      expect(after - before, `reaching level ${reached}`).toBe(LEVEL_UP_ATTACK_AT.includes(reached) ? LEVEL_UP_ATTACK : 0);
    }
  });

  it('earns a skill pick and puts an offer on the table, and says so on the kill line', () => {
    const state = oneHitDuel('robot', { stats: { experience: need(1) - reward } });
    const next = attackEnemy(state);
    expect(next.player.skillPicks).toBe(1);
    expect(next.player.skillOffer).not.toBeNull();
    expect(next.log).toHaveLength(state.log.length + 1);
    const line = next.log.at(-1)!.message;
    expect(line).toContain('擊敗');
    expect(line).toContain('升到 Lv 2');
    expect(line).toContain('請選擇技能');
    expectSavable(next);
    expect(viaJson(next)).toEqual(next);
  });

  it('uses no random numbers', () => {
    const state = oneHitDuel('robot', { stats: { experience: need(1) - reward } });
    expect(attackEnemy(state).rngState).toBe(state.rngState);
  });
});

describe('catching up and the level cap', () => {
  it('a save with more experience than the threshold levels up as many times as it can on the next kill', () => {
    const next = attackEnemy(oneHitDuel('drone', { stats: { level: 1, experience: 30 } }));
    const total = 30 + ENEMY_DEFS.drone.xpReward;
    expect(next.player.stats.level).toBe(3);
    expect(next.player.stats.experience).toBe(total - need(1) - need(2));
    expect(next.player.skillPicks).toBe(2);
    expectSavable(next);
  });

  it('level 1 with 1,000,000 experience climbs to the cap, earns one pick per level and stops', () => {
    const next = attackEnemy(oneHitDuel('robot', { stats: { level: 1, experience: 1_000_000 } }));
    expect(next.player.stats.level).toBe(MAX_LEVEL);
    expect(next.player.skillPicks).toBe(MAX_LEVEL - 1);
    expect(next.player.skillPicks).toBeLessThanOrEqual(skillLevelsLeft(next.player.skills));
    expect(Number.isFinite(next.player.stats.experience)).toBe(true);
    expect(next.player.skillOffer).not.toBeNull();
    expectSavable(next);
  });

  it('at the cap a kill changes neither level nor experience, and offers nothing', () => {
    const state = oneHitDuel('robot', { stats: { level: MAX_LEVEL, experience: 7 } });
    const next = attackEnemy(state);
    expect(next.player.stats.level).toBe(MAX_LEVEL);
    expect(next.player.stats.experience).toBe(7);
    expect(next.player.skillPicks).toBe(0);
    expect(next.player.skillOffer).toBeNull();
    expect(next.log.at(-1)!.message).not.toContain('經驗');
  });

  it('a save above the cap (level 99, 1,000,000 experience) is read and played without a hitch', () => {
    const state = oneHitDuel('robot', { stats: { level: 99, experience: 1_000_000 } });
    expectSavable(state);
    const next = attackEnemy(state);
    expect(next.player.stats.level).toBe(99);
    expect(next.player.stats.experience).toBe(1_000_000);
    expect(next.player.skillOffer).toBeNull();
    for (const value of Object.values(next.player.stats)) expect(Number.isFinite(value)).toBe(true);
    expectSavable(next);
  });

  it('never earns more picks than there are skill levels left to learn', () => {
    // Four skills maxed and the fifth one level short: only one pick can ever be used.
    const skills = SKILL_IDS.map((id, i) => ({ id, level: i === 0 ? MAX_SKILL_LEVEL - 1 : MAX_SKILL_LEVEL }));
    const next = attackEnemy(oneHitDuel('robot', { skills, stats: { level: 1, experience: 1_000_000 } }));
    expect(next.player.skillPicks).toBe(1);
    expect(next.player.skillOffer).toEqual([SKILL_IDS[0]]);
  });

  it('with every skill maxed there is nothing to pick', () => {
    const skills = SKILL_IDS.map((id) => ({ id, level: MAX_SKILL_LEVEL }));
    const next = attackEnemy(oneHitDuel('robot', { skills, stats: { experience: need(1) - ENEMY_DEFS.robot.xpReward } }));
    expect(next.player.stats.level).toBe(2);
    expect(next.player.skillPicks).toBe(0);
    expect(next.player.skillOffer).toBeNull();
    expectSavable(next);
  });
});

describe('a level-up blocks play until a skill is chosen', () => {
  it('a state with a pending offer cannot attack at all (the choice comes first)', () => {
    const state = oneHitDuel('robot', { stats: { experience: need(1) - ENEMY_DEFS.robot.xpReward } });
    const leveled: GameState = attackEnemy(state);
    const blocked = applyAction(leveled, { type: 'endTurn' });
    expect(blocked.turn).toBe(leveled.turn);
    expect(blocked.log.at(-1)!.message).toBe('請先選擇技能。');
  });
});
