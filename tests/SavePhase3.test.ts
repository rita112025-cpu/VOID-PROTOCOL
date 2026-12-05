import { describe, expect, it } from 'vitest';
import { createNewGame } from '../src/core/GameEngine';
import type { GameState } from '../src/core/GameState';
import { ATTACKS_PER_TURN } from '../src/entities/Player';
import { MAX_ITEM_ID, PLAYER_LIMITS, validateGameState } from '../src/systems/SaveSchema';
import { createSaveSystem, type StorageLike } from '../src/systems/SaveSystem';
import { findTile, startRoomFreeTiles } from './helpers/enemyStates';

type Raw = Record<string, any>;

const baseState = createNewGame('phase3-save');
const raw = (state: GameState = baseState): Raw => JSON.parse(JSON.stringify(state)) as Raw;
const problem = (value: Raw) => validateGameState(value);

/** A valid Phase 3 state that uses every new field. */
function richState(): Raw {
  const state = raw();
  const free = startRoomFreeTiles(baseState);
  state.player.equipment = { weapon: 'assault-rifle', armor: 'heavy-armor', chip: 'critical-chance' };
  state.player.attacksLeft = 2;
  state.player.inventory = [
    { item: 'medkit', count: 9 },
    { item: 'oxygen-canister', count: 1 },
    { item: 'railgun', count: 1 },
    { item: 'railgun', count: 1 },
    { item: 'light-armor', count: 1 },
  ];
  state.player.skills = [
    { id: 'tough-hide', level: 2 },
    { id: 'power-strike', level: 1 },
  ];
  state.player.skillPicks = 2;
  state.player.skillOffer = ['pulse-wave', 'power-strike', 'lung-capacity'];
  state.player.effects = [{ kind: 'rebreather', turnsLeft: 7 }];
  state.player.itemUsesLeft = 0;
  state.groundItems = [
    { id: 3, item: 'energy-cell', position: free[0] },
    { id: 5, item: 'medkit', position: free[0] },
    { id: 9, item: 'plasma-pistol', position: free[1] },
  ];
  state.nextItemId = 10;
  return state;
}

type Case = [name: string, mutate: (state: Raw) => void];

describe('a state using every Phase 3 field', () => {
  it('is valid and survives a save and load unchanged', () => {
    const state = richState();
    expect(problem(state)).toBeNull();

    const data = new Map<string, string>();
    const storage: StorageLike = { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) };
    const saves = createSaveSystem({ storage, now: () => 1 });
    expect(saves.save('manual', state as unknown as GameState)).toEqual({ ok: true, backupKey: null });
    const loaded = saves.load('manual');
    expect(loaded.kind === 'ok' && loaded.state).toEqual(state);
    expect(loaded.kind === 'ok' && loaded.migratedFrom).toBeNull();
  });

  it('a fresh game is valid too', () => {
    expect(problem(raw())).toBeNull();
  });
});

describe('player stats', () => {
  const valid: Case[] = [
    ['hp equal to maxHp', () => undefined],
    ['maxHp at its limit', (s) => ((s.player.stats.maxHp = 9999), (s.player.stats.hp = 9999))],
    ['maxOxygen at its limit', (s) => ((s.player.stats.maxOxygen = 999), (s.player.stats.oxygen = 999))],
    ['maxEnergy at its limit', (s) => ((s.player.stats.maxEnergy = 999), (s.player.stats.energy = 999))],
    ['oxygen 0', (s) => (s.player.stats.oxygen = 0)],
    ['energy 0', (s) => (s.player.stats.energy = 0)],
    ['level 1', (s) => (s.player.stats.level = 1)],
    ['level 99', (s) => (s.player.stats.level = 99)],
    ['experience 0', (s) => (s.player.stats.experience = 0)],
    ['experience 1,000,000', (s) => (s.player.stats.experience = 1_000_000)],
    ['fractional attack and defense (still allowed)', (s) => ((s.player.stats.attack = 5.5), (s.player.stats.defense = 1.25))],
  ];
  const corrupt: Case[] = [
    ['hp above maxHp', (s) => (s.player.stats.hp = s.player.stats.maxHp + 1)],
    ['fractional hp', (s) => (s.player.stats.hp = 10.5)],
    ['negative hp', (s) => (s.player.stats.hp = -1)],
    ['maxHp 0', (s) => ((s.player.stats.maxHp = 0), (s.player.stats.hp = 0))],
    ['maxHp above its limit', (s) => ((s.player.stats.maxHp = 10_000), (s.player.stats.hp = 1))],
    ['fractional maxHp', (s) => ((s.player.stats.maxHp = 30.5), (s.player.stats.hp = 1))],
    ['oxygen above maxOxygen', (s) => (s.player.stats.oxygen = s.player.stats.maxOxygen + 1)],
    ['negative oxygen', (s) => (s.player.stats.oxygen = -1)],
    ['fractional oxygen', (s) => (s.player.stats.oxygen = 0.5)],
    ['maxOxygen above its limit', (s) => (s.player.stats.maxOxygen = 1000)],
    ['energy above maxEnergy', (s) => (s.player.stats.energy = s.player.stats.maxEnergy + 1)],
    ['negative energy', (s) => (s.player.stats.energy = -1)],
    ['maxEnergy above its limit', (s) => (s.player.stats.maxEnergy = 1000)],
    ['level 0', (s) => (s.player.stats.level = 0)],
    ['level 100', (s) => (s.player.stats.level = 100)],
    ['fractional level', (s) => (s.player.stats.level = 1.5)],
    ['negative experience', (s) => (s.player.stats.experience = -1)],
    ['experience above its limit', (s) => (s.player.stats.experience = 1_000_001)],
    ['fractional experience', (s) => (s.player.stats.experience = 0.5)],
    ['non-finite attack', (s) => (s.player.stats.attack = null)],
  ];
  it.each(valid)('accepts %s', (_n, mutate) => {
    const s = raw();
    mutate(s);
    expect(problem(s)).toBeNull();
  });
  it.each(corrupt)('rejects %s', (_n, mutate) => {
    const s = raw();
    mutate(s);
    expect(problem(s)).not.toBeNull();
  });
});

describe('equipment', () => {
  const valid: Case[] = [
    ['empty slots', () => undefined],
    ['a weapon, armor and chip in their own slots', (s) => (s.player.equipment = { weapon: 'railgun', armor: 'energy-shield', chip: 'damage-boost' })],
  ];
  const corrupt: Case[] = [
    ['a missing equipment object', (s) => delete s.player.equipment],
    ['an armor in the weapon slot', (s) => (s.player.equipment.weapon = 'light-armor')],
    ['a weapon in the armor slot', (s) => (s.player.equipment.armor = 'railgun')],
    ['a weapon in the chip slot', (s) => (s.player.equipment.chip = 'railgun')],
    ['a chip in the weapon slot', (s) => (s.player.equipment.weapon = 'damage-boost')],
    ['an unknown id', (s) => (s.player.equipment.weapon = 'laser-sword')],
    ['a consumable in a slot', (s) => (s.player.equipment.chip = 'medkit')],
    ['undefined instead of null', (s) => (s.player.equipment.armor = undefined)],
  ];
  it.each(valid)('accepts %s', (_n, mutate) => {
    const s = raw();
    mutate(s);
    expect(problem(s)).toBeNull();
  });
  it.each(corrupt)('rejects %s', (_n, mutate) => {
    const s = raw();
    mutate(s);
    expect(problem(s)).not.toBeNull();
  });
});

describe('attacksLeft depends on whether a weapon is equipped', () => {
  it(`without a weapon the cap is ${ATTACKS_PER_TURN}: 1 passes, 2 is corrupt`, () => {
    const s = raw();
    s.player.attacksLeft = 1;
    expect(problem(s)).toBeNull();
    s.player.attacksLeft = 2;
    expect(problem(s)).not.toBeNull();
  });

  it(`with a weapon the cap is ${PLAYER_LIMITS.attacksLeftWithWeapon}: 9 passes, 10 is corrupt`, () => {
    const s = raw();
    s.player.equipment.weapon = 'assault-rifle';
    s.player.attacksLeft = PLAYER_LIMITS.attacksLeftWithWeapon;
    expect(problem(s)).toBeNull();
    s.player.attacksLeft = PLAYER_LIMITS.attacksLeftWithWeapon + 1;
    expect(problem(s)).not.toBeNull();
  });

  it('armor or a chip does not raise the cap', () => {
    const s = raw();
    s.player.equipment.armor = 'light-armor';
    s.player.equipment.chip = 'damage-boost';
    s.player.attacksLeft = 2;
    expect(problem(s)).not.toBeNull();
  });

  it('negative or fractional attacksLeft is corrupt', () => {
    for (const bad of [-1, 0.5]) {
      const s = raw();
      s.player.attacksLeft = bad;
      expect(problem(s), String(bad)).not.toBeNull();
    }
  });
});

describe('inventory', () => {
  const eight = ['medkit', 'oxygen-canister', 'energy-cell', 'rebreather', 'railgun', 'plasma-pistol', 'light-armor', 'damage-boost'].map(
    (item) => ({ item, count: 1 }),
  );
  const valid: Case[] = [
    ['an empty inventory', () => undefined],
    ['exactly 8 slots', (s) => (s.player.inventory = eight)],
    ['a full stack of 9', (s) => (s.player.inventory = [{ item: 'medkit', count: 9 }])],
    ['two copies of the same equipment in two slots', (s) => (s.player.inventory = [{ item: 'railgun', count: 1 }, { item: 'railgun', count: 1 }])],
  ];
  const corrupt: Case[] = [
    ['9 slots', (s) => (s.player.inventory = [...eight, { item: 'energy-blade', count: 1 }])],
    ['a stack of 10', (s) => (s.player.inventory = [{ item: 'medkit', count: 10 }])],
    ['a stack of 0', (s) => (s.player.inventory = [{ item: 'medkit', count: 0 }])],
    ['a fractional count', (s) => (s.player.inventory = [{ item: 'medkit', count: 1.5 }])],
    ['an unknown item', (s) => (s.player.inventory = [{ item: 'phaser', count: 1 }])],
    ['equipment with a count of 2', (s) => (s.player.inventory = [{ item: 'railgun', count: 2 }])],
    ['the same consumable in two slots', (s) => (s.player.inventory = [{ item: 'medkit', count: 2 }, { item: 'medkit', count: 3 }])],
    ['a slot that is not an object', (s) => (s.player.inventory = ['medkit'])],
    ['an inventory that is not an array', (s) => (s.player.inventory = {})],
  ];
  it.each(valid)('accepts %s', (_n, mutate) => {
    const s = raw();
    mutate(s);
    expect(problem(s)).toBeNull();
  });
  it.each(corrupt)('rejects %s', (_n, mutate) => {
    const s = raw();
    mutate(s);
    expect(problem(s)).not.toBeNull();
  });
});

describe('skills, skill picks and the skill offer', () => {
  const valid: Case[] = [
    ['no skills', () => undefined],
    ['all five skills at level 3', (s) => (s.player.skills = ['power-strike', 'pulse-wave', 'emergency-repair', 'tough-hide', 'lung-capacity'].map((id) => ({ id, level: 3 })))],
    ['skillPicks 99', (s) => (s.player.skillPicks = 99)],
    ['an offer of one skill with a pick pending', (s) => ((s.player.skillPicks = 1), (s.player.skillOffer = ['tough-hide']))],
    ['an offer of three skills', (s) => ((s.player.skillPicks = 3), (s.player.skillOffer = ['tough-hide', 'pulse-wave', 'lung-capacity']))],
    ['an offer that upgrades a learned skill', (s) => ((s.player.skills = [{ id: 'tough-hide', level: 2 }]), (s.player.skillPicks = 1), (s.player.skillOffer = ['tough-hide']))],
    ['picks pending but no offer made yet', (s) => (s.player.skillPicks = 2)],
  ];
  const corrupt: Case[] = [
    ['a skill with level 0', (s) => (s.player.skills = [{ id: 'tough-hide', level: 0 }])],
    ['a skill with level 4', (s) => (s.player.skills = [{ id: 'tough-hide', level: 4 }])],
    ['a fractional skill level', (s) => (s.player.skills = [{ id: 'tough-hide', level: 1.5 }])],
    ['an unknown skill', (s) => (s.player.skills = [{ id: 'teleport', level: 1 }])],
    ['a skill listed twice', (s) => (s.player.skills = [{ id: 'tough-hide', level: 1 }, { id: 'tough-hide', level: 2 }])],
    ['skillPicks -1', (s) => (s.player.skillPicks = -1)],
    ['skillPicks 100', (s) => (s.player.skillPicks = 100)],
    ['fractional skillPicks', (s) => (s.player.skillPicks = 0.5)],
    ['an empty offer', (s) => ((s.player.skillPicks = 1), (s.player.skillOffer = []))],
    ['an offer of four skills', (s) => ((s.player.skillPicks = 1), (s.player.skillOffer = ['tough-hide', 'pulse-wave', 'lung-capacity', 'power-strike']))],
    ['an offer with a duplicate', (s) => ((s.player.skillPicks = 1), (s.player.skillOffer = ['tough-hide', 'tough-hide']))],
    ['an offer with an unknown skill', (s) => ((s.player.skillPicks = 1), (s.player.skillOffer = ['teleport']))],
    ['an offer of a skill already at level 3', (s) => ((s.player.skills = [{ id: 'tough-hide', level: 3 }]), (s.player.skillPicks = 1), (s.player.skillOffer = ['tough-hide']))],
    ['an offer without a pending pick (skillPicks 0)', (s) => ((s.player.skillPicks = 0), (s.player.skillOffer = ['tough-hide']))],
    ['an offer on a lost run', (s) => ((s.status = 'lost'), (s.lostReason = 'enemy'), (s.player.stats.hp = 0), (s.player.skillPicks = 1), (s.player.skillOffer = ['tough-hide']))],
    ['an offer on a won run', (s) => ((s.status = 'won'), (s.player.skillPicks = 1), (s.player.skillOffer = ['tough-hide']))],
    ['an offer that is not an array', (s) => ((s.player.skillPicks = 1), (s.player.skillOffer = 'tough-hide'))],
    ['a missing skillOffer', (s) => delete s.player.skillOffer],
  ];
  it.each(valid)('accepts %s', (_n, mutate) => {
    const s = raw();
    mutate(s);
    expect(problem(s)).toBeNull();
  });
  it.each(corrupt)('rejects %s', (_n, mutate) => {
    const s = raw();
    mutate(s);
    expect(problem(s)).not.toBeNull();
  });
});

describe('effects and the item action allowance', () => {
  const valid: Case[] = [
    ['no effects', () => undefined],
    ['an effect with 1 turn left', (s) => (s.player.effects = [{ kind: 'rebreather', turnsLeft: 1 }])],
    ['an effect with 99 turns left', (s) => (s.player.effects = [{ kind: 'rebreather', turnsLeft: 99 }])],
    ['itemUsesLeft 0', (s) => (s.player.itemUsesLeft = 0)],
    ['itemUsesLeft 1', (s) => (s.player.itemUsesLeft = 1)],
  ];
  const corrupt: Case[] = [
    ['an effect with 0 turns left', (s) => (s.player.effects = [{ kind: 'rebreather', turnsLeft: 0 }])],
    ['an effect with 100 turns left', (s) => (s.player.effects = [{ kind: 'rebreather', turnsLeft: 100 }])],
    ['an effect with fractional turns', (s) => (s.player.effects = [{ kind: 'rebreather', turnsLeft: 1.5 }])],
    ['an unknown effect', (s) => (s.player.effects = [{ kind: 'haste', turnsLeft: 3 }])],
    ['the same effect twice', (s) => (s.player.effects = [{ kind: 'rebreather', turnsLeft: 3 }, { kind: 'rebreather', turnsLeft: 4 }])],
    ['effects that are not an array', (s) => (s.player.effects = null)],
    ['itemUsesLeft 2', (s) => (s.player.itemUsesLeft = 2)],
    ['itemUsesLeft -1', (s) => (s.player.itemUsesLeft = -1)],
    ['a missing itemUsesLeft', (s) => delete s.player.itemUsesLeft],
  ];
  it.each(valid)('accepts %s', (_n, mutate) => {
    const s = raw();
    mutate(s);
    expect(problem(s)).toBeNull();
  });
  it.each(corrupt)('rejects %s', (_n, mutate) => {
    const s = raw();
    mutate(s);
    expect(problem(s)).not.toBeNull();
  });
});

describe('ground items', () => {
  const [a, b] = startRoomFreeTiles(baseState) as [{ x: number; y: number }, { x: number; y: number }];
  const exit = findTile(baseState.map, 'exit');
  const wall = findTile(baseState.map, 'wall');
  const item = (id: number, kind = 'medkit', position: { x: number; y: number } = a) => ({ id, item: kind, position });

  const valid: Case[] = [
    ['no items', () => undefined],
    ['items on one tile', (s) => ((s.groundItems = [item(1), item(2, 'energy-cell')]), (s.nextItemId = 3))],
    ['an item on the player tile', (s) => ((s.groundItems = [item(1, 'medkit', s.player.position)]), (s.nextItemId = 2))],
    ['non-consecutive ascending ids', (s) => ((s.groundItems = [item(2), item(7, 'railgun', b)]), (s.nextItemId = 8))],
    ['the highest allowed id', (s) => ((s.groundItems = [item(MAX_ITEM_ID)]), (s.nextItemId = MAX_ITEM_ID + 1))],
  ];
  const corrupt: Case[] = [
    ['ids out of order', (s) => ((s.groundItems = [item(2), item(1)]), (s.nextItemId = 3))],
    ['a repeated id', (s) => ((s.groundItems = [item(1), item(1)]), (s.nextItemId = 2))],
    ['id 0', (s) => ((s.groundItems = [item(0)]), (s.nextItemId = 1))],
    ['an id above the limit', (s) => ((s.groundItems = [item(MAX_ITEM_ID + 1)]), (s.nextItemId = MAX_ITEM_ID + 1))],
    ['a fractional id', (s) => ((s.groundItems = [item(1.5)]), (s.nextItemId = 2))],
    ['nextItemId equal to the highest id', (s) => ((s.groundItems = [item(3)]), (s.nextItemId = 3))],
    ['nextItemId 0', (s) => (s.nextItemId = 0)],
    ['nextItemId above the limit', (s) => (s.nextItemId = MAX_ITEM_ID + 2)],
    ['a fractional nextItemId', (s) => (s.nextItemId = 1.5)],
    ['an unknown item kind', (s) => ((s.groundItems = [item(1, 'phaser')]), (s.nextItemId = 2))],
    ['an item in a wall', (s) => ((s.groundItems = [item(1, 'medkit', wall)]), (s.nextItemId = 2))],
    ['an item on the exit', (s) => ((s.groundItems = [item(1, 'medkit', exit)]), (s.nextItemId = 2))],
    ['an item out of bounds', (s) => ((s.groundItems = [item(1, 'medkit', { x: -1, y: 0 })]), (s.nextItemId = 2))],
    ['an item beyond the map width', (s) => ((s.groundItems = [item(1, 'medkit', { x: s.map.width, y: 0 })]), (s.nextItemId = 2))],
    ['an item without a position', (s) => ((s.groundItems = [{ id: 1, item: 'medkit' }]), (s.nextItemId = 2))],
    ['groundItems not an array', (s) => (s.groundItems = {})],
    ['groundItems missing', (s) => delete s.groundItems],
    ['nextItemId missing', (s) => delete s.nextItemId],
  ];
  it.each(valid)('accepts %s', (_n, mutate) => {
    const s = raw();
    mutate(s);
    expect(problem(s)).toBeNull();
  });
  it.each(corrupt)('rejects %s', (_n, mutate) => {
    const s = raw();
    mutate(s);
    expect(problem(s)).not.toBeNull();
  });
});
