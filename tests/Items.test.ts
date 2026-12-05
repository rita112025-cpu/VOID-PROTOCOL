import { describe, expect, it } from 'vitest';
import { applyAction, createNewGame } from '../src/core/GameEngine';
import type { GameState } from '../src/core/GameState';
import { CONSUMABLE_DEFS } from '../src/data/items';
import { ITEM_USES_PER_TURN } from '../src/entities/Player';
import { hasGameplayChange } from '../src/core/stateChange';
import { carrying, expectSavable, onlyLogged, viaJson, withPlayer } from './helpers/loadout';

const medkit = CONSUMABLE_DEFS.medkit;
const canister = CONSUMABLE_DEFS['oxygen-canister'];
const cell = CONSUMABLE_DEFS['energy-cell'];
const rebreather = CONSUMABLE_DEFS.rebreather;
if (medkit.effect !== 'heal-hp' || canister.effect !== 'restore-oxygen' || cell.effect !== 'restore-energy' || rebreather.effect !== 'start-effect') {
  throw new Error('item table changed shape');
}

const start = (): GameState => createNewGame('items');

describe('using consumables', () => {
  it('a Medkit heals by its amount, takes one from the stack and uses the turn item action', () => {
    const state = carrying(withPlayer(start(), { stats: { hp: 5 } }), [['medkit', 3]]);
    const next = applyAction(state, { type: 'useItem', item: 'medkit' });
    expect(next.player.stats.hp).toBe(5 + medkit.amount);
    expect(next.player.inventory).toEqual([{ item: 'medkit', count: 2 }]);
    expect(next.player.itemUsesLeft).toBe(ITEM_USES_PER_TURN - 1);
    expectSavable(next);
  });

  it('healing stops at maxHp and the last one removes the slot', () => {
    const state = carrying(withPlayer(start(), { stats: { hp: 29, maxHp: 30 } }), ['medkit']);
    const next = applyAction(state, { type: 'useItem', item: 'medkit' });
    expect(next.player.stats.hp).toBe(30);
    expect(next.player.inventory).toEqual([]);
  });

  it('an Oxygen Canister restores oxygen up to the maximum', () => {
    const low = carrying(withPlayer(start(), { stats: { oxygen: 10 } }), ['oxygen-canister']);
    expect(applyAction(low, { type: 'useItem', item: 'oxygen-canister' }).player.stats.oxygen).toBe(10 + canister.amount);
    const nearFull = carrying(withPlayer(start(), { stats: { oxygen: 99, maxOxygen: 100 } }), ['oxygen-canister']);
    expect(applyAction(nearFull, { type: 'useItem', item: 'oxygen-canister' }).player.stats.oxygen).toBe(100);
  });

  it('an Energy Cell restores energy up to the maximum', () => {
    const low = carrying(withPlayer(start(), { stats: { energy: 0 } }), ['energy-cell']);
    expect(applyAction(low, { type: 'useItem', item: 'energy-cell' }).player.stats.energy).toBe(cell.amount);
    const nearFull = carrying(withPlayer(start(), { stats: { energy: 19, maxEnergy: 20 } }), ['energy-cell']);
    expect(applyAction(nearFull, { type: 'useItem', item: 'energy-cell' }).player.stats.energy).toBe(20);
  });

  it('a Rebreather starts its timed effect', () => {
    const state = carrying(start(), ['rebreather']);
    const next = applyAction(state, { type: 'useItem', item: 'rebreather' });
    expect(next.player.effects).toEqual([{ kind: rebreather.kind, turnsLeft: rebreather.turns }]);
    expect(next.player.inventory).toEqual([]);
    expectSavable(next);
  });

  it('every success is a gameplay change and survives a save round trip', () => {
    const state = carrying(withPlayer(start(), { stats: { hp: 5 } }), ['medkit']);
    const next = applyAction(state, { type: 'useItem', item: 'medkit' });
    expect(hasGameplayChange(state, next)).toBe(true);
    expect(viaJson(next)).toEqual(next);
  });
});

describe('refused item use costs nothing', () => {
  const refusals: Array<[string, GameState, Parameters<typeof applyAction>[1]]> = [
    ['a Medkit at full HP', carrying(start(), ['medkit']), { type: 'useItem', item: 'medkit' }],
    ['an Oxygen Canister at full oxygen', carrying(start(), ['oxygen-canister']), { type: 'useItem', item: 'oxygen-canister' }],
    ['an Energy Cell at full energy', carrying(start(), ['energy-cell']), { type: 'useItem', item: 'energy-cell' }],
    ['an item that is not carried', withPlayer(start(), { stats: { hp: 5 } }), { type: 'useItem', item: 'medkit' }],
    ['a piece of equipment', carrying(start(), ['railgun']), { type: 'useItem', item: 'railgun' }],
    [
      'a second item action in the same turn',
      withPlayer(carrying(withPlayer(start(), { stats: { hp: 5 } }), ['medkit']), { itemUsesLeft: 0 }),
      { type: 'useItem', item: 'medkit' },
    ],
    [
      'a Rebreather while one is already running',
      withPlayer(carrying(start(), ['rebreather']), { effects: [{ kind: 'rebreather', turnsLeft: 5 }] }),
      { type: 'useItem', item: 'rebreather' },
    ],
  ];

  it.each(refusals)('%s', (_name, state, action) => {
    const next = applyAction(state, action);
    expect(onlyLogged(state, next)).toBe(true);
    expect(hasGameplayChange(state, next)).toBe(false);
  });
});

describe('one item action per turn', () => {
  it('a second use is refused, and ending the turn gives the action back', () => {
    const state = carrying(withPlayer(start(), { stats: { hp: 5 } }), [['medkit', 3]]);
    const once = applyAction(state, { type: 'useItem', item: 'medkit' });
    const twice = applyAction(once, { type: 'useItem', item: 'medkit' });
    expect(onlyLogged(once, twice)).toBe(true);
    expect(twice.player.inventory).toEqual([{ item: 'medkit', count: 2 }]);

    const nextTurn = applyAction(once, { type: 'endTurn' });
    expect(nextTurn.player.itemUsesLeft).toBe(ITEM_USES_PER_TURN);
    const third = applyAction(nextTurn, { type: 'useItem', item: 'medkit' });
    expect(third.player.inventory).toEqual([{ item: 'medkit', count: 1 }]);
  });
});
