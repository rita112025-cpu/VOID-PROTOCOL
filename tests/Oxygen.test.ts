import { describe, expect, it } from 'vitest';
import { applyAction, startRun } from '../src/core/GameEngine';
import type { GameState } from '../src/core/GameState';
import { hasGameplayChange } from '../src/core/stateChange';
import { OXYGEN_DRAIN_PER_TURN, SUFFOCATION_DAMAGE } from '../src/data/balance';
import { CONSUMABLE_DEFS } from '../src/data/items';
import { createSaveSystem, type StorageLike } from '../src/systems/SaveSystem';
import { arena, corridor } from './helpers/arena';
import { carrying, expectSavable, onlyLogged, viaJson, withPlayer } from './helpers/loadout';
import { SPEC_SEEDS } from './fixtures/seeds';

/** A quiet arena (no enemies) so only the survival rules act. */
const quiet = (): GameState => arena(corridor(6), { player: { x: 2, y: 1 }, enemies: [] });
const endTurn = (state: GameState): GameState => applyAction(state, { type: 'endTurn' });
const endTurns = (state: GameState, n: number): GameState => Array.from({ length: n }).reduce<GameState>((s) => endTurn(s), state);
const trace = (state: GameState, n: number, read: (s: GameState) => number): number[] => {
  const values: number[] = [];
  let current = state;
  for (let i = 0; i < n; i++) {
    current = endTurn(current);
    values.push(read(current));
  }
  return values;
};
const oxygen = (s: GameState) => s.player.stats.oxygen;

const rebreather = CONSUMABLE_DEFS.rebreather;
if (rebreather.effect !== 'start-effect') throw new Error('item table changed shape');

describe('oxygen drains every turn', () => {
  it('by the drain amount each end of turn, and a quiet turn writes no log line', () => {
    const state = quiet();
    const next = endTurn(state);
    expect(oxygen(next)).toBe(oxygen(state) - OXYGEN_DRAIN_PER_TURN);
    expect(next.log).toEqual(state.log);
    expect(trace(state, 5, oxygen)).toEqual([1, 2, 3, 4, 5].map((n) => oxygen(state) - n * OXYGEN_DRAIN_PER_TURN));
  });

  it('is a gameplay change and the state stays savable', () => {
    const state = quiet();
    const next = endTurn(state);
    expect(hasGameplayChange(state, next)).toBe(true);
    expectSavable(next);
  });

  it('does not drain while the player acts, only when the turn ends', () => {
    const state = quiet();
    const moved = applyAction(state, { type: 'move', direction: 'right' });
    expect(oxygen(moved)).toBe(oxygen(state));
  });

  it('never goes below 0 and reports running out exactly once', () => {
    const low = withPlayer(quiet(), { stats: { oxygen: 1 } });
    const out = endTurn(low);
    expect(oxygen(out)).toBe(0);
    expect(out.log.filter((e) => e.message.includes('氧氣耗盡'))).toHaveLength(1);
    const later = endTurns(out, 3);
    expect(oxygen(later)).toBe(0);
    expect(later.log.filter((e) => e.message.includes('氧氣耗盡'))).toHaveLength(1);
  });
});

describe('Oxygen Efficiency drains only on odd turns', () => {
  const efficient = (turn: number) => withPlayer({ ...quiet(), turn }, { equipment: { chip: 'oxygen-efficiency' } });

  it('turns 1, 3, 5 drain and 2, 4, 6 do not', () => {
    const start = oxygen(efficient(1));
    expect(trace(efficient(1), 6, oxygen)).toEqual([start - 1, start - 1, start - 2, start - 2, start - 3, start - 3]);
  });

  it('starting on an even turn the first end of turn is a free one', () => {
    const start = oxygen(efficient(2));
    expect(trace(efficient(2), 4, oxygen)).toEqual([start, start - 1, start - 1, start - 2]);
  });

  it('halves the drain over a long stretch', () => {
    const plain = trace(quiet(), 20, oxygen).at(-1)!;
    const chip = trace(efficient(1), 20, oxygen).at(-1)!;
    expect(oxygen(quiet()) - chip).toBe((oxygen(quiet()) - plain) / 2);
  });
});

describe('the Rebreather effect', () => {
  const worn = () => {
    const state = carrying(quiet(), ['rebreather']);
    return applyAction(state, { type: 'useItem', item: 'rebreather' });
  };

  it('stops the drain for exactly its number of end-of-turn checks, then the drain resumes', () => {
    const start = oxygen(worn());
    const values = trace(worn(), rebreather.turns + 2, oxygen);
    for (let i = 0; i < rebreather.turns; i++) expect(values[i], `check ${i + 1}`).toBe(start);
    expect(values[rebreather.turns]).toBe(start - 1);
    expect(values[rebreather.turns + 1]).toBe(start - 2);
  });

  it('counts down once per turn and is removed after its last turn', () => {
    let state = worn();
    expect(state.player.effects).toEqual([{ kind: 'rebreather', turnsLeft: rebreather.turns }]);
    state = endTurn(state);
    expect(state.player.effects).toEqual([{ kind: 'rebreather', turnsLeft: rebreather.turns - 1 }]);
    state = endTurns(state, rebreather.turns - 2);
    expect(state.player.effects).toEqual([{ kind: 'rebreather', turnsLeft: 1 }]);
    const ended = endTurn(state);
    expect(ended.player.effects).toEqual([]);
    expect(ended.log.at(-1)!.message).toContain('效果結束');
    expectSavable(ended);
  });

  it('can be used again once it has ended', () => {
    const ended = endTurns(worn(), rebreather.turns);
    const again = applyAction(carrying(ended, ['rebreather']), { type: 'useItem', item: 'rebreather' });
    expect(again.player.effects).toHaveLength(1);
  });

  it('with Oxygen Efficiency as well, nothing drains while it runs', () => {
    const state = withPlayer(worn(), { equipment: { chip: 'oxygen-efficiency' } });
    expect(trace(state, 3, oxygen)).toEqual([oxygen(state), oxygen(state), oxygen(state)]);
  });
});

describe('a Rebreather saved in the middle of its effect counts on after loading', () => {
  const roundTrip = (state: GameState): GameState => {
    const data = new Map<string, string>();
    const storage: StorageLike = { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) };
    const saves = createSaveSystem({ storage, now: () => 1 });
    saves.save('manual', state);
    const loaded = saves.load('manual');
    if (loaded.kind !== 'ok') throw new Error('state must load');
    return loaded.state;
  };

  it('every step equals the run that never saved; the effect ends after the last check and the drain resumes the next', () => {
    const start = applyAction(carrying(quiet(), ['rebreather']), { type: 'useItem', item: 'rebreather' });
    let plain = endTurns(start, 5);
    let saved = roundTrip(plain);
    expect(saved).toEqual(plain);
    const startOxygen = oxygen(start);
    for (let check = 6; check <= rebreather.turns + 1; check++) {
      plain = endTurn(plain);
      saved = endTurn(saved);
      expect(saved, `check ${check}`).toEqual(plain);
      if (check < rebreather.turns) expect(plain.player.effects).toHaveLength(1);
      if (check === rebreather.turns) {
        expect(plain.player.effects).toEqual([]);
        expect(oxygen(plain)).toBe(startOxygen);
      }
      if (check === rebreather.turns + 1) expect(oxygen(plain)).toBe(startOxygen - 1);
    }
  });
});

describe('suffocation', () => {
  const choking = (extra: Parameters<typeof withPlayer>[1] = {}) => withPlayer(quiet(), { ...extra, stats: { ...extra.stats, oxygen: 0 } });

  it('costs HP each end of turn once oxygen is 0, and says so in the log', () => {
    const state = choking();
    const next = endTurn(state);
    expect(next.player.stats.hp).toBe(state.player.stats.hp - SUFFOCATION_DAMAGE);
    expect(next.log.at(-1)!.message).toContain('缺氧');
    expect(next.status).toBe('playing');
    expect(endTurn(next).player.stats.hp).toBe(state.player.stats.hp - 2 * SUFFOCATION_DAMAGE);
  });

  it('the turn the oxygen runs out already hurts', () => {
    const next = endTurn(withPlayer(quiet(), { stats: { oxygen: 1 } }));
    expect(oxygen(next)).toBe(0);
    expect(next.player.stats.hp).toBe(quiet().player.stats.hp - SUFFOCATION_DAMAGE);
  });

  it('ignores defense: huge defense and Heavy Armor change nothing', () => {
    const plain = endTurn(choking()).player.stats.hp;
    expect(endTurn(choking({ stats: { defense: 500 } })).player.stats.hp).toBe(plain);
    expect(endTurn(choking({ equipment: { armor: 'heavy-armor' } })).player.stats.hp).toBe(plain);
  });

  it('ignores an Energy Shield and spends no energy on it', () => {
    const plain = endTurn(choking()).player.stats.hp;
    const state = choking({ equipment: { armor: 'energy-shield' }, stats: { oxygen: 0, energy: 20 } });
    const next = endTurn(state);
    expect(next.player.stats.hp).toBe(plain);
    expect(next.player.stats.energy).toBe(20);
  });

  it('does not stop for anything else equipped or carried', () => {
    const next = endTurn(choking({ equipment: { chip: 'oxygen-efficiency', armor: 'light-armor' } }));
    expect(next.player.stats.hp).toBe(quiet().player.stats.hp - SUFFOCATION_DAMAGE);
  });

  it('a running Rebreather stops it (rule B, confirmed by the user): no damage, oxygen stays 0, for exactly its turns', () => {
    const used = applyAction(carrying(choking(), ['rebreather']), { type: 'useItem', item: 'rebreather' });
    const startHp = used.player.stats.hp;
    let state = used;
    for (let check = 1; check <= rebreather.turns; check++) {
      state = endTurn(state);
      expect(state.player.stats.hp, `check ${check}`).toBe(startHp);
      expect(oxygen(state), `check ${check}`).toBe(0);
      expect(state.status).toBe('playing');
    }
    expect(state.player.effects).toEqual([]);
    const resumed = endTurn(state);
    expect(resumed.player.stats.hp).toBe(startHp - SUFFOCATION_DAMAGE);
    expect(oxygen(resumed)).toBe(0);
  });

  it('with very low HP the player survives the whole effect, then suffocates when it ends', () => {
    const used = applyAction(carrying(choking({ stats: { hp: 1 } }), ['rebreather']), { type: 'useItem', item: 'rebreather' });
    let state = used;
    for (let check = 1; check <= rebreather.turns; check++) {
      state = endTurn(state);
      expect(state.status, `check ${check}`).toBe('playing');
      expect(state.player.stats.hp).toBe(1);
    }
    const dead = endTurn(state);
    expect(dead.status).toBe('lost');
    expect(dead.lostReason).toBe('suffocation');
  });

  it('the protection comes from the running effect only: no effect, no protection, even when one is carried', () => {
    const state = carrying(choking(), ['rebreather']);
    expect(endTurn(state).player.stats.hp).toBe(state.player.stats.hp - SUFFOCATION_DAMAGE);
  });

  it('an Oxygen Canister ends it', () => {
    const state = carrying(choking(), ['oxygen-canister']);
    const used = applyAction(state, { type: 'useItem', item: 'oxygen-canister' });
    const next = endTurn(used);
    expect(next.player.stats.hp).toBe(state.player.stats.hp);
    expect(oxygen(next)).toBeGreaterThan(0);
  });
});

describe('dying of suffocation', () => {
  const dying = (hp: number, oxygenLeft = 0) => withPlayer(quiet(), { stats: { hp, oxygen: oxygenLeft } });

  it('ends the run on the same turn through the common defeat flow', () => {
    const state = dying(SUFFOCATION_DAMAGE);
    const lost = endTurn(state);
    expect(lost.status).toBe('lost');
    expect(lost.lostReason).toBe('suffocation');
    expect(lost.player.stats.hp).toBe(0);
    expect(lost.turn).toBe(state.turn);
    expect(lost.log.at(-1)!.message).toBe('你窒息了……');
    expectSavable(lost);
    expect(viaJson(lost)).toEqual(lost);
    expect(hasGameplayChange(state, lost)).toBe(true);
  });

  it('HP never goes below 0 (1 HP left, 2 damage)', () => {
    expect(endTurn(dying(1)).player.stats.hp).toBe(0);
  });

  it('oxygen and HP reaching 0 on the same turn: the player is lost that turn', () => {
    const lost = endTurn(dying(SUFFOCATION_DAMAGE, 1));
    expect(lost.status).toBe('lost');
    expect(lost.lostReason).toBe('suffocation');
    expect(oxygen(lost)).toBe(0);
  });

  it('skips the rest of the upkeep: no energy regained', () => {
    // (Effects cannot be counted down here: the only effect, the Rebreather, prevents suffocation while it runs.)
    const state = withPlayer(dying(SUFFOCATION_DAMAGE), { stats: { energy: 3 }, equipment: { chip: 'energy-recovery' } });
    const lost = endTurn(state);
    expect(lost.status).toBe('lost');
    expect(lost.player.stats.energy).toBe(3);
  });

  it('afterwards every action returns the very same state', () => {
    const lost = endTurn(dying(SUFFOCATION_DAMAGE));
    for (const action of [
      { type: 'endTurn' },
      { type: 'move', direction: 'left' },
      { type: 'attack', targetId: 1 },
      { type: 'useItem', item: 'medkit' },
      { type: 'equip', item: 'railgun' },
      { type: 'unequip', slot: 'weapon' },
    ] as const) {
      expect(applyAction(lost, action)).toBe(lost);
    }
  });
});

describe('a whole run without enemies', () => {
  it('drains 100 oxygen, then suffocates until lost; every step is savable', () => {
    let state = quiet();
    const { oxygen: startOxygen, hp: startHp } = state.player.stats;
    let steps = 0;
    while (state.status === 'playing') {
      state = endTurn(state);
      steps += 1;
      expectSavable(state);
      expect(steps).toBeLessThan(500);
    }
    expect(state.lostReason).toBe('suffocation');
    // Oxygen reaches 0 on end of turn `startOxygen`; each end of turn from then on costs 2 HP.
    expect(steps).toBe(startOxygen + Math.ceil(startHp / SUFFOCATION_DAMAGE) - 1);
    expect(state.turn).toBe(steps);
  });
});

describe('real runs (seeds 1..100)', () => {
  it.each(SPEC_SEEDS)('seed %s: one oxygen per turn, no random numbers used', (seed) => {
    let state = startRun(seed);
    const startRng = state.rngState;
    const startOxygen = state.player.stats.oxygen;
    for (let i = 0; i < 40 && state.status === 'playing'; i++) {
      state = endTurn(state);
      if (state.status !== 'playing') break;
      expect(oxygen(state), `${seed} turn ${state.turn}`).toBe(startOxygen - (state.turn - 1) * OXYGEN_DRAIN_PER_TURN);
      expect(state.rngState).toBe(startRng);
    }
  });
});

describe('refusals are not touched by survival', () => {
  it('a refused action still changes nothing but the log', () => {
    const state = quiet();
    expect(onlyLogged(state, applyAction(state, { type: 'useItem', item: 'medkit' }))).toBe(true);
  });
});
