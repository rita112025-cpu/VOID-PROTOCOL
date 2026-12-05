import { describe, expect, it } from 'vitest';
import { applyAction, createNewGame } from '../src/core/GameEngine';
import type { GameState } from '../src/core/GameState';
import { hasGameplayChange } from '../src/core/stateChange';
import { INVENTORY_CAPACITY } from '../src/data/balance';
import { ARMOR_DEFS, WEAPON_DEFS } from '../src/data/weapons';
import { ITEM_USES_PER_TURN } from '../src/entities/Player';
import { effectiveStats } from '../src/systems/StatsSystem';
import { findTile } from './helpers/enemyStates';
import { carrying, expectSavable, onlyLogged, viaJson, withPlayer } from './helpers/loadout';

const start = (): GameState => createNewGame('equipment');

describe('equip', () => {
  it('moves a weapon from the inventory into its slot and uses the turn item action', () => {
    const next = applyAction(carrying(start(), ['plasma-pistol']), { type: 'equip', item: 'plasma-pistol' });
    expect(next.player.equipment.weapon).toBe('plasma-pistol');
    expect(next.player.inventory).toEqual([]);
    expect(next.player.itemUsesLeft).toBe(ITEM_USES_PER_TURN - 1);
    expectSavable(next);
  });

  it('fills the armor and chip slots without touching the weapon slot', () => {
    let state = carrying(start(), ['light-armor', 'damage-boost']);
    state = applyAction(state, { type: 'equip', item: 'light-armor' });
    state = applyAction(applyAction(state, { type: 'endTurn' }), { type: 'equip', item: 'damage-boost' });
    expect(state.player.equipment).toEqual({ weapon: null, armor: 'light-armor', chip: 'damage-boost' });
  });

  it('swapping puts the old piece back in the inventory', () => {
    const state = carrying(withPlayer(start(), { equipment: { weapon: 'energy-blade' } }), ['railgun']);
    const next = applyAction(state, { type: 'equip', item: 'railgun' });
    expect(next.player.equipment.weapon).toBe('railgun');
    expect(next.player.inventory).toEqual([{ item: 'energy-blade', count: 1 }]);
    expectSavable(next);
  });

  it('swapping works even when the inventory is full', () => {
    const fillers = ['medkit', 'oxygen-canister', 'energy-cell', 'rebreather', 'plasma-pistol', 'light-armor', 'damage-boost'] as const;
    const state = carrying(withPlayer(start(), { equipment: { weapon: 'energy-blade' } }), [...fillers, 'railgun']);
    expect(state.player.inventory).toHaveLength(INVENTORY_CAPACITY);
    const next = applyAction(state, { type: 'equip', item: 'railgun' });
    expect(next.player.equipment.weapon).toBe('railgun');
    expect(next.player.inventory).toHaveLength(INVENTORY_CAPACITY);
    expect(next.player.inventory.some((slot) => slot.item === 'energy-blade')).toBe(true);
    expectSavable(next);
  });

  it('the effective stats change at once', () => {
    const state = carrying(start(), ['heavy-armor']);
    const next = applyAction(state, { type: 'equip', item: 'heavy-armor' });
    expect(effectiveStats(next.player).defense).toBe(state.player.stats.defense + ARMOR_DEFS['heavy-armor'].defenseBonus);
  });

  const refusals: Array<[string, GameState, Parameters<typeof applyAction>[1]]> = [
    ['an item that is not carried', start(), { type: 'equip', item: 'railgun' }],
    ['a consumable', carrying(start(), ['medkit']), { type: 'equip', item: 'medkit' }],
    ['a second item action in the same turn', withPlayer(carrying(start(), ['railgun']), { itemUsesLeft: 0 }), { type: 'equip', item: 'railgun' }],
  ];
  it.each(refusals)('refuses %s and costs nothing', (_name, state, action) => {
    const next = applyAction(state, action);
    expect(onlyLogged(state, next)).toBe(true);
    expect(hasGameplayChange(state, next)).toBe(false);
  });
});

describe('unequip', () => {
  it('moves the piece back to the inventory and uses the turn item action', () => {
    const state = withPlayer(start(), { equipment: { armor: 'light-armor' } });
    const next = applyAction(state, { type: 'unequip', slot: 'armor' });
    expect(next.player.equipment.armor).toBeNull();
    expect(next.player.inventory).toEqual([{ item: 'light-armor', count: 1 }]);
    expect(next.player.itemUsesLeft).toBe(ITEM_USES_PER_TURN - 1);
    expectSavable(next);
  });

  it('is refused for an empty slot, a full inventory and a spent item action', () => {
    const full = carrying(withPlayer(start(), { equipment: { chip: 'damage-boost' } }), [
      'medkit',
      'oxygen-canister',
      'energy-cell',
      'rebreather',
      'plasma-pistol',
      'light-armor',
      'railgun',
      'heavy-armor',
    ]);
    const cases: Array<[GameState, Parameters<typeof applyAction>[1]]> = [
      [start(), { type: 'unequip', slot: 'weapon' }],
      [full, { type: 'unequip', slot: 'chip' }],
      [withPlayer(start(), { equipment: { chip: 'damage-boost' }, itemUsesLeft: 0 }), { type: 'unequip', slot: 'chip' }],
    ];
    for (const [state, action] of cases) {
      const next = applyAction(state, action);
      expect(onlyLogged(state, next)).toBe(true);
      expect(hasGameplayChange(state, next)).toBe(false);
    }
  });
});

describe('equipment changes only ever lower this turn\'s resources', () => {
  const rifleTurn = (extra: Partial<GameState['player']> = {}) =>
    withPlayer(start(), { equipment: { weapon: 'assault-rifle' }, attacksLeft: WEAPON_DEFS['assault-rifle'].attacksPerTurn, ...extra });

  it('equipping the Rifle gives no extra attack this turn; the next turn gives the full count', () => {
    const state = carrying(start(), ['assault-rifle']);
    const equipped = applyAction(state, { type: 'equip', item: 'assault-rifle' });
    expect(equipped.player.attacksLeft).toBe(0);
    const nextTurn = applyAction(equipped, { type: 'endTurn' });
    expect(nextTurn.player.attacksLeft).toBe(WEAPON_DEFS['assault-rifle'].attacksPerTurn);
  });

  it('taking the Rifle off leaves no attacks, and the state still loads (no-weapon cap is 1)', () => {
    const next = applyAction(rifleTurn(), { type: 'unequip', slot: 'weapon' });
    expect(next.player.attacksLeft).toBe(0);
    expectSavable(next);
    expect(viaJson(next)).toEqual(next);
  });

  it('swapping the weapon after attacking does not give another attack', () => {
    // One Rifle shot is spent (1 left); swapping to a one-shot weapon must not leave that 1 intact.
    for (const other of ['energy-blade', 'railgun', 'plasma-pistol'] as const) {
      const state = carrying(rifleTurn({ attacksLeft: 1 }), [other]);
      const next = applyAction(state, { type: 'equip', item: other });
      expect(next.player.attacksLeft, other).toBe(0);
      expectSavable(next);
    }
  });

  it('changing armor or a chip leaves attacks alone', () => {
    const state = carrying(rifleTurn({ attacksLeft: 2 }), ['light-armor']);
    expect(applyAction(state, { type: 'equip', item: 'light-armor' }).player.attacksLeft).toBe(2);
    const withChip = withPlayer(carrying(rifleTurn({ attacksLeft: 1 }), ['damage-boost']), {});
    expect(applyAction(withChip, { type: 'equip', item: 'damage-boost' }).player.attacksLeft).toBe(1);
  });

  it('equipping Heavy Armor lowers moves left to the new movement, but never raises them', () => {
    const effective = (armor: 'heavy-armor') => effectiveStats(withPlayer(start(), { equipment: { armor } }).player).movement;
    const full = carrying(withPlayer(start(), { movesLeft: start().player.stats.movement }), ['heavy-armor']);
    expect(applyAction(full, { type: 'equip', item: 'heavy-armor' }).player.movesLeft).toBe(effective('heavy-armor'));
    const spent = carrying(withPlayer(start(), { movesLeft: 1 }), ['heavy-armor']);
    expect(applyAction(spent, { type: 'equip', item: 'heavy-armor' }).player.movesLeft).toBe(1);
  });

  it('taking Heavy Armor off does not hand back moves', () => {
    const state = withPlayer(start(), { equipment: { armor: 'heavy-armor' }, movesLeft: 1 });
    expect(applyAction(state, { type: 'unequip', slot: 'armor' }).player.movesLeft).toBe(1);
  });
});

describe('turn reset reads the equipment', () => {
  it('endTurn restores the weapon\'s attack count and the armor-adjusted movement', () => {
    const state = withPlayer(start(), { equipment: { weapon: 'assault-rifle', armor: 'heavy-armor' }, attacksLeft: 0, movesLeft: 0 });
    const next = applyAction(state, { type: 'endTurn' });
    expect(next.player.attacksLeft).toBe(WEAPON_DEFS['assault-rifle'].attacksPerTurn);
    expect(next.player.movesLeft).toBe(effectiveStats(state.player).movement);
    expectSavable(next);
  });

  it('arriving on the next floor also restores attacks and movement from the equipment', () => {
    const base = withPlayer(createNewGame('descend-armed', 2), {
      equipment: { weapon: 'assault-rifle', armor: 'heavy-armor' },
      attacksLeft: 0,
      movesLeft: 0,
    });
    const onExit = { ...base, floorBossDefeated: true, player: { ...base.player, position: findTile(base.map, 'exit') } };
    const next = applyAction(onExit, { type: 'endTurn' });
    expect(next.floor).toBe(2);
    expect(next.player.attacksLeft).toBe(WEAPON_DEFS['assault-rifle'].attacksPerTurn);
    expect(next.player.movesLeft).toBe(effectiveStats(base.player).movement);
    expectSavable(next);
  });
});
