import { describe, expect, it } from 'vitest';
import { calculateDamage } from '../src/combat/DamageCalculator';
import { applyAction, createNewGame } from '../src/core/GameEngine';
import type { GameAction } from '../src/core/GameEngine';
import type { GameState } from '../src/core/GameState';
import { hasGameplayChange } from '../src/core/stateChange';
import { XP_TO_NEXT } from '../src/data/balance';
import { ENEMY_DEFS } from '../src/data/enemies';
import { SKILL_DEFS, SKILL_IDS, type SkillId } from '../src/data/skills';
import { rollDrop } from '../src/world/LootSpawner';
import { createSaveSystem, type StorageLike } from '../src/systems/SaveSystem';
import { arena, corridor, enemyById } from './helpers/arena';
import { progressAfter } from './helpers/experience';
import { attackEnemy, oneHitDuel, toughDuel } from './helpers/fighting';
import { expectSavable, onlyLogged, viaJson, withPlayer } from './helpers/loadout';

const choose = (state: GameState, skill: SkillId): GameState => applyAction(state, { type: 'chooseSkill', skill });
const use = (state: GameState, skill: SkillId, targetId?: number): GameState =>
  applyAction(state, { type: 'useSkill', skill, ...(targetId === undefined ? {} : { targetId }) });
const levelDef = (skill: SkillId, level: number) => SKILL_DEFS[skill].levels[level - 1]!;
const withOffer = (offer: SkillId[], picks = 1, extra = {}) => withPlayer(createNewGame('skills'), { skillOffer: offer, skillPicks: picks, ...extra });

describe('choosing a skill', () => {
  it('learns a new skill at level 1, uses up the pick and clears the offer', () => {
    const next = choose(withOffer(['power-strike', 'tough-hide']), 'power-strike');
    expect(next.player.skills).toEqual([{ id: 'power-strike', level: 1 }]);
    expect(next.player.skillPicks).toBe(0);
    expect(next.player.skillOffer).toBeNull();
    expect(next.log.at(-1)!.message).toContain('Power Strike');
    expectSavable(next);
  });

  it('raises a skill that is already learned by one level', () => {
    const state = withOffer(['power-strike'], 1, { skills: [{ id: 'power-strike', level: 1 }] });
    expect(choose(state, 'power-strike').player.skills).toEqual([{ id: 'power-strike', level: 2 }]);
  });

  it('a skill outside the offer, or no offer at all, is refused without any change', () => {
    const state = withOffer(['power-strike']);
    const outside = choose(state, 'tough-hide');
    expect(onlyLogged(state, outside)).toBe(true);
    const none = createNewGame('no-offer');
    expect(onlyLogged(none, choose(none, 'power-strike'))).toBe(true);
  });

  it('when more picks are waiting the next offer comes up at once; otherwise none', () => {
    const two = choose(withOffer(['power-strike', 'pulse-wave', 'tough-hide'], 2), 'power-strike');
    expect(two.player.skillPicks).toBe(1);
    expect(two.player.skillOffer).not.toBeNull();
    expectSavable(two);
    const finished = choose(two, two.player.skillOffer![0]!);
    expect(finished.player.skillPicks).toBe(0);
    expect(finished.player.skillOffer).toBeNull();
  });

  it('a pending offer survives a save and load and still blocks', () => {
    const state = withOffer(['power-strike', 'pulse-wave']);
    expectSavable(state);
    expect(viaJson(state)).toEqual(state);
  });
});

describe('passive skills write only the increase into the base stats', () => {
  it('Tough Hide: each level adds the difference to the previous level, once', () => {
    let state = withOffer(['tough-hide'], 3);
    const base = state.player.stats.defense;
    let previous = 0;
    for (let level = 1; level <= 3; level++) {
      state = choose({ ...state, player: { ...state.player, skillOffer: ['tough-hide'] } }, 'tough-hide');
      const total = levelDef('tough-hide', level).effects.defense!;
      expect(state.player.stats.defense, `level ${level}`).toBe(base + total);
      expect(total - previous).toBeGreaterThan(0);
      previous = total;
    }
    expect(viaJson(state)).toEqual(state); // a saved game holds the result, nothing is added on loading
  });

  it('Lung Capacity: max oxygen and the oxygen on hand both grow by the increase', () => {
    let state = withOffer(['lung-capacity'], 3, { stats: { oxygen: 40 } });
    const baseMax = state.player.stats.maxOxygen;
    for (let level = 1; level <= 3; level++) {
      state = choose({ ...state, player: { ...state.player, skillOffer: ['lung-capacity'] } }, 'lung-capacity');
      const total = levelDef('lung-capacity', level).effects.maxOxygen!;
      expect(state.player.stats.maxOxygen, `level ${level}`).toBe(baseMax + total);
      expect(state.player.stats.oxygen, `level ${level}`).toBe(40 + total);
      expectSavable(state);
    }
  });

  it('a save holding the Lung Capacity result is valid, and one more oxygen than the maximum is not', () => {
    const top = levelDef('lung-capacity', 3).effects.maxOxygen!;
    const full = createNewGame('lung');
    const max = full.player.stats.maxOxygen + top;
    expectSavable(withPlayer(full, { stats: { maxOxygen: max, oxygen: max }, skills: [{ id: 'lung-capacity', level: 3 }] }));
    expect(() => expectSavable(withPlayer(full, { stats: { maxOxygen: max, oxygen: max + 1 }, skills: [{ id: 'lung-capacity', level: 3 }] }))).toThrow();
  });
});

describe('the pending choice blocks everything else', () => {
  const pending = withOffer(['power-strike', 'pulse-wave']);
  const actions: GameAction[] = [
    { type: 'move', direction: 'right' },
    { type: 'attack', targetId: 1 },
    { type: 'endTurn' },
    { type: 'useItem', item: 'medkit' },
    { type: 'equip', item: 'railgun' },
    { type: 'unequip', slot: 'weapon' },
    { type: 'useSkill', skill: 'power-strike', targetId: 1 },
  ];
  it.each(actions)('%j is refused with the one line, nothing else changed', (action) => {
    const next = applyAction(pending, action);
    expect(onlyLogged(pending, next)).toBe(true);
    expect(next.log.at(-1)!.message).toBe('請先選擇技能。');
    expect(hasGameplayChange(pending, next)).toBe(false);
  });

  it('after choosing, play goes on', () => {
    const next = applyAction(choose(pending, 'power-strike'), { type: 'endTurn' });
    expect(next.turn).toBe(pending.turn + 1);
  });
});

describe('using a skill: refusals cost nothing and draw no random number', () => {
  const learnedAll = (level = 1, extra: Parameters<typeof toughDuel>[1] = {}) =>
    toughDuel('robot', { skills: SKILL_IDS.map((id) => ({ id, level })), ...extra });

  it('not learned, or passive', () => {
    const state = toughDuel('robot');
    expect(onlyLogged(state, use(state, 'power-strike', 1))).toBe(true);
    const all = learnedAll();
    expect(onlyLogged(all, use(all, 'tough-hide'))).toBe(true);
    expect(onlyLogged(all, use(all, 'lung-capacity'))).toBe(true);
  });

  it('no attack left, no energy, no such target, out of reach', () => {
    const spent = learnedAll(1, { attacksLeft: 0 });
    expect(onlyLogged(spent, use(spent, 'power-strike', 1))).toBe(true);
    expect(onlyLogged(spent, use(spent, 'pulse-wave'))).toBe(true);
    const tired = learnedAll(1, { stats: { energy: levelDef('power-strike', 1).energy - 1 } });
    expect(onlyLogged(tired, use(tired, 'power-strike', 1))).toBe(true);
    const state = learnedAll();
    expect(onlyLogged(state, use(state, 'power-strike', 99))).toBe(true);
    expect(onlyLogged(state, use(state, 'power-strike'))).toBe(true);
    const far = arena(corridor(8), { player: { x: 1, y: 1 }, enemies: [{ kind: 'robot', position: { x: 5, y: 1 }, hp: 900, maxHp: 900 }] });
    const farLearned = withPlayer(far, { skills: [{ id: 'power-strike', level: 1 }] });
    expect(onlyLogged(farLearned, use(farLearned, 'power-strike', 1))).toBe(true);
  });

  it('a wall in the way of a ranged weapon; Pulse Wave with nobody in range', () => {
    const walled = arena(['#########', '#.#.....#', '#########'], { player: { x: 1, y: 1 }, enemies: [{ kind: 'robot', position: { x: 4, y: 1 }, hp: 900, maxHp: 900 }] });
    const armed = withPlayer(walled, { skills: [{ id: 'power-strike', level: 1 }, { id: 'pulse-wave', level: 2 }], equipment: { weapon: 'plasma-pistol' } });
    expect(onlyLogged(armed, use(armed, 'power-strike', 1))).toBe(true);
    expect(onlyLogged(armed, use(armed, 'pulse-wave'))).toBe(true);
  });

  it('Emergency Repair at full HP, or with the item action spent', () => {
    const full = learnedAll();
    expect(onlyLogged(full, use(full, 'emergency-repair'))).toBe(true);
    const hurt = learnedAll(1, { stats: { hp: 5 }, itemUsesLeft: 0 });
    expect(onlyLogged(hurt, use(hurt, 'emergency-repair'))).toBe(true);
  });

  it('none of them touches rngState', () => {
    const state = learnedAll(1, { stats: { energy: 0 } });
    expect(use(state, 'power-strike', 1).rngState).toBe(state.rngState);
  });
});

describe('Power Strike', () => {
  it.each([1, 2, 3])('level %i: damage is attack times its multiplier minus defense, and it costs its energy and one attack', (level) => {
    const def = levelDef('power-strike', level);
    const state = toughDuel('robot', { skills: [{ id: 'power-strike', level }] });
    const next = use(state, 'power-strike', 1);
    const expected = calculateDamage(state.player.stats.attack * def.effects.multiplier!, ENEMY_DEFS.robot.defense);
    expect(enemyById(state, 1).hp - enemyById(next, 1).hp).toBe(expected);
    expect(next.player.stats.energy).toBe(state.player.stats.energy - def.energy);
    expect(next.player.attacksLeft).toBe(state.player.attacksLeft - 1);
    expect(next.player.itemUsesLeft).toBe(state.player.itemUsesLeft);
    expectSavable(next);
  });

  it('a higher level never hits softer', () => {
    const damage = (level: number) => {
      const state = toughDuel('robot', { skills: [{ id: 'power-strike', level }] });
      return enemyById(state, 1).hp - enemyById(use(state, 'power-strike', 1), 1).hp;
    };
    expect(damage(2)).toBeGreaterThanOrEqual(damage(1));
    expect(damage(3)).toBeGreaterThanOrEqual(damage(2));
  });

  it('pays only its own energy, not the weapon\'s', () => {
    const def = levelDef('power-strike', 1);
    const state = toughDuel('robot', { skills: [{ id: 'power-strike', level: 1 }], equipment: { weapon: 'railgun' } });
    expect(use(state, 'power-strike', 1).player.stats.energy).toBe(state.player.stats.energy - def.energy);
  });

  it('follows the weapon\'s reach', () => {
    const far = arena(corridor(8), { player: { x: 1, y: 1 }, enemies: [{ kind: 'robot', position: { x: 4, y: 1 }, hp: 900, maxHp: 900 }] });
    const state = withPlayer(far, { skills: [{ id: 'power-strike', level: 1 }], equipment: { weapon: 'plasma-pistol' } });
    expect(enemyById(use(state, 'power-strike', 1), 1).hp).toBeLessThan(900);
  });

  it('a kill is one log line with the experience, and a survivor turns on the player', () => {
    const duel = oneHitDuel('robot', { skills: [{ id: 'power-strike', level: 1 }] });
    const killed = use(duel, 'power-strike', 1);
    expect(killed.enemies).toEqual([]);
    expect(killed.player.stats.experience).toBe(progressAfter(1, 0, ENEMY_DEFS.robot.xpReward).experience);
    expect(killed.player.stats.level).toBe(progressAfter(1, 0, ENEMY_DEFS.robot.xpReward).level);
    expect(killed.log).toHaveLength(duel.log.length + 1);
    expect(killed.log.at(-1)!.message).toContain('擊敗');
    const tough = toughDuel('robot', { skills: [{ id: 'power-strike', level: 1 }] });
    const wounded = enemyById(use(tough, 'power-strike', 1), 1);
    expect(wounded.aiState).toBe('chase');
    expect(wounded.lastSeen).toEqual(tough.player.position);
  });
});

describe('Pulse Wave', () => {
  /** Enemies at the given x positions on a corridor; the player at x = 3. */
  const wave = (level: number, xs: number[], wall?: number) => {
    const rows = corridor(8).map((row, y) => (y === 1 && wall !== undefined ? row.slice(0, wall) + '#' + row.slice(wall + 1) : row));
    const state = arena(rows, {
      player: { x: 3, y: 1 },
      enemies: xs.map((x) => ({ kind: 'robot' as const, position: { x, y: 1 }, hp: 900, maxHp: 900 })),
    });
    return withPlayer(state, { skills: [{ id: 'pulse-wave', level }] });
  };
  const hit = (before: GameState, after: GameState, id: number) => enemyById(before, id).hp - (after.enemies.find((e) => e.id === id)?.hp ?? 0);

  it('level 1 reaches only the next tiles, level 2 and 3 two tiles', () => {
    const l1 = use(wave(1, [2, 4, 1, 5]), 'pulse-wave');
    expect(hit(wave(1, [2, 4, 1, 5]), l1, 1)).toBeGreaterThan(0);
    expect(hit(wave(1, [2, 4, 1, 5]), l1, 2)).toBeGreaterThan(0);
    expect(hit(wave(1, [2, 4, 1, 5]), l1, 3)).toBe(0);
    expect(hit(wave(1, [2, 4, 1, 5]), l1, 4)).toBe(0);
    for (const level of [2, 3]) {
      const before = wave(level, [2, 4, 1, 5]);
      const after = use(before, 'pulse-wave');
      expect([1, 2, 3, 4].map((id) => hit(before, after, id) > 0), `level ${level}`).toEqual([true, true, true, true]);
    }
  });

  it('nobody further than its range is hit', () => {
    const before = wave(3, [7]);
    expect(onlyLogged(before, use(before, 'pulse-wave'))).toBe(true);
  });

  it('a tile away needs no view, two tiles away does: a wall between blocks the farther one only', () => {
    // Player x = 3, wall at x = 4 hides x = 5 from view; x = 2 is next to the player.
    const before = wave(2, [2, 5], 4);
    const after = use(before, 'pulse-wave');
    expect(hit(before, after, 1)).toBeGreaterThan(0);
    expect(hit(before, after, 2)).toBe(0);
  });

  it('damage uses the multiplier and each enemy\'s own defense; costs its energy and one attack, not the item action', () => {
    for (let level = 1; level <= 3; level++) {
      const def = levelDef('pulse-wave', level);
      const before = wave(level, [2]);
      const after = use(before, 'pulse-wave');
      expect(hit(before, after, 1)).toBe(calculateDamage(before.player.stats.attack * def.effects.multiplier!, ENEMY_DEFS.robot.defense));
      expect(after.player.stats.energy).toBe(before.player.stats.energy - def.energy);
      expect(after.player.attacksLeft).toBe(before.player.attacksLeft - 1);
      expect(after.player.itemUsesLeft).toBe(before.player.itemUsesLeft);
    }
  });

  it('defeats several enemies at once: their experience adds up, one log line, valid state', () => {
    const state = arena(corridor(6), {
      player: { x: 3, y: 1 },
      enemies: [
        { kind: 'drone', position: { x: 2, y: 1 }, hp: 1, maxHp: 1 },
        { kind: 'mutant', position: { x: 4, y: 1 }, hp: 1, maxHp: 1 },
      ],
    });
    const armed = withPlayer(state, { skills: [{ id: 'pulse-wave', level: 1 }] });
    const next = use(armed, 'pulse-wave');
    expect(next.enemies).toEqual([]);
    const expected = progressAfter(1, 0, ENEMY_DEFS.drone.xpReward + ENEMY_DEFS.mutant.xpReward);
    expect(next.player.stats.experience).toBe(expected.experience);
    expect(next.player.stats.level).toBe(expected.level);
    expect(next.log).toHaveLength(armed.log.length + 1);
    expectSavable(next);
  });

  it('a kill that brings a level-up puts the offer on the table', () => {
    const state = arena(corridor(6), { player: { x: 3, y: 1 }, enemies: [{ kind: 'robot', position: { x: 2, y: 1 }, hp: 1, maxHp: 1 }] });
    const armed = withPlayer(state, { skills: [{ id: 'pulse-wave', level: 1 }], stats: { experience: XP_TO_NEXT[0]! - 1 } });
    const next = use(armed, 'pulse-wave');
    expect(next.player.stats.level).toBe(2);
    expect(next.player.skillOffer).not.toBeNull();
  });
});

describe('Emergency Repair', () => {
  it.each([1, 2, 3])('level %i: heals its amount (up to the maximum), costs its energy and the item action', (level) => {
    const def = levelDef('emergency-repair', level);
    const state = oneHitDuel('robot', { skills: [{ id: 'emergency-repair', level }], stats: { hp: 1, maxHp: 100 } });
    const next = use(state, 'emergency-repair');
    expect(next.player.stats.hp).toBe(1 + def.effects.heal!);
    expect(next.player.stats.energy).toBe(state.player.stats.energy - def.energy);
    expect(next.player.itemUsesLeft).toBe(state.player.itemUsesLeft - 1);
    expect(next.player.attacksLeft).toBe(state.player.attacksLeft);
    expectSavable(next);
  });

  it('never heals above the maximum', () => {
    const state = oneHitDuel('robot', { skills: [{ id: 'emergency-repair', level: 3 }], stats: { hp: 29, maxHp: 30 } });
    expect(use(state, 'emergency-repair').player.stats.hp).toBe(30);
  });

  it('once per turn: it shares the item action with Medkits', () => {
    const state = oneHitDuel('robot', { skills: [{ id: 'emergency-repair', level: 1 }], stats: { hp: 1, maxHp: 100 } });
    const once = use(state, 'emergency-repair');
    expect(onlyLogged(once, use(once, 'emergency-repair'))).toBe(true);
  });
});

describe('skills do not crit and use no random numbers', () => {
  it('even with a Critical Chance chip, using a skill leaves rngState alone', () => {
    const state = toughDuel('robot', { skills: [{ id: 'power-strike', level: 1 }, { id: 'pulse-wave', level: 1 }], equipment: { chip: 'critical-chance' } });
    expect(use(state, 'power-strike', 1).rngState).toBe(state.rngState);
    expect(use(state, 'pulse-wave').rngState).toBe(state.rngState);
  });
});

describe('every skill in the table is covered', () => {
  it('has a kind that matches whether it can be used', () => {
    for (const id of SKILL_IDS) {
      const def = SKILL_DEFS[id];
      const state = toughDuel('robot', { skills: [{ id, level: 1 }], stats: { hp: 1 } });
      const next = use(state, id, 1);
      if (def.kind === 'passive') expect(onlyLogged(state, next), id).toBe(true);
      else expect(hasGameplayChange(state, next), id).toBe(true);
    }
  });

  it('plain attacks still work next to skills', () => {
    const state = toughDuel('robot', { skills: SKILL_IDS.map((id) => ({ id, level: 1 })) });
    expect(enemyById(attackEnemy(state), 1).hp).toBeLessThan(900);
  });
});


describe('Pulse Wave defeating several enemies: settled one by one in id order', () => {
  /** Two one-hit enemies next to the player, with ids chosen so that both drop something. */
  function doubleKill(experience: number) {
    const seed = 'wave-drops';
    const dropping: number[] = [];
    for (let id = 1; dropping.length < 2; id++) if (rollDrop(seed, 1, id) !== null) dropping.push(id);
    const [low, high] = dropping as [number, number];
    const base = arena(corridor(6), {
      player: { x: 3, y: 1 },
      enemies: [
        { kind: 'drone', id: low, position: { x: 4, y: 1 }, hp: 1, maxHp: 1 },
        { kind: 'mutant', id: high, position: { x: 2, y: 1 }, hp: 1, maxHp: 1 },
      ],
    });
    const state = withPlayer({ ...base, seed }, { skills: [{ id: 'pulse-wave', level: 1 }], stats: { experience } });
    return { state, low, high, seed };
  }

  it('drops get ascending item ids in enemy id order, each where its enemy fell; one log line names both', () => {
    const { state, low, high, seed } = doubleKill(0);
    const next = use(state, 'pulse-wave');
    expect(next.groundItems).toEqual([
      { id: state.nextItemId, item: rollDrop(seed, 1, low), position: { x: 4, y: 1 } },
      { id: state.nextItemId + 1, item: rollDrop(seed, 1, high), position: { x: 2, y: 1 } },
    ]);
    expect(next.nextItemId).toBe(state.nextItemId + 2);
    expect(next.log).toHaveLength(state.log.length + 1);
    const line = next.log.at(-1)!.message;
    expect(line.indexOf('Drone')).toBeLessThan(line.indexOf('Mutant'));
    expect(line.match(/擊敗/g)).toHaveLength(2);
    expect(line.match(/掉落/g)).toHaveLength(2);
    expect(next.rngState).toBe(state.rngState);
    expectSavable(next);
  });

  it('the experience of both counts, and the level-up from their sum brings one pick and an offer', () => {
    // Drone first (lower id): its experience alone stays below the threshold, the Mutant's then crosses it.
    const drone = ENEMY_DEFS.drone.xpReward;
    const mutant = ENEMY_DEFS.mutant.xpReward;
    const start = Math.max(0, XP_TO_NEXT[0]! - drone - mutant);
    expect(start + drone).toBeLessThan(XP_TO_NEXT[0]!);
    expect(start + drone + mutant).toBeGreaterThanOrEqual(XP_TO_NEXT[0]!);
    const { state } = doubleKill(start);
    const next = use(state, 'pulse-wave');
    expect(next.player.stats.level).toBe(2);
    expect(next.player.stats.experience).toBe(start + drone + mutant - XP_TO_NEXT[0]!);
    expect(next.player.skillPicks).toBe(1);
    expect(next.player.skillOffer).not.toBeNull();
    expect(next.log.at(-1)!.message).toContain('升到 Lv 2');
  });
});

describe('a pending choice across a save', () => {
  const roundTrip = (state: GameState): GameState => {
    const data = new Map<string, string>();
    const storage: StorageLike = { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) };
    const saves = createSaveSystem({ storage, now: () => 1 });
    saves.save('auto', state);
    const loaded = saves.load('auto');
    if (loaded.kind !== 'ok') throw new Error('must load');
    return loaded.state;
  };

  it('a game saved while waiting for a choice still blocks after loading, and choosing gives the same as without saving', () => {
    const leveled = attackEnemy(oneHitDuel('robot', { stats: { experience: XP_TO_NEXT[0]! - ENEMY_DEFS.robot.xpReward } }));
    expect(leveled.player.skillOffer).not.toBeNull();
    const loaded = roundTrip(leveled);
    expect(loaded).toEqual(leveled);
    const blocked = applyAction(loaded, { type: 'endTurn' });
    expect(onlyLogged(loaded, blocked)).toBe(true);
    expect(blocked.log.at(-1)!.message).toBe('請先選擇技能。');
    const skill = loaded.player.skillOffer![0]!;
    const fromLoaded = applyAction(choose(loaded, skill), { type: 'endTurn' });
    const fromLive = applyAction(choose(leveled, skill), { type: 'endTurn' });
    expect(fromLoaded).toEqual(fromLive);
    expect(fromLoaded.turn).toBe(leveled.turn + 1);
  });
});
