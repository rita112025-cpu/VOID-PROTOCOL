import { describe, expect, it } from 'vitest';
import { applyAction, createNewGame, startRun, type GameAction } from '../src/core/GameEngine';
import type { GameState } from '../src/core/GameState';
import { RandomGenerator } from '../src/core/RandomGenerator';
import { EVENT_DEFS, EVENT_KINDS, EVENT_OPTIONS, EVENT_TUNING, type EventKind, type EventOption } from '../src/data/events';
import { CHIP_IDS, WEAPON_IDS } from '../src/data/weapons';
import { CONSUMABLE_IDS, EQUIPMENT_IDS, type ItemId } from '../src/data/items';
import { createEnemy } from '../src/entities/Enemy';
import { grantExperience, xpToNext } from '../src/systems/ExperienceSystem';
import { eventDamage, eventRefusal, eventWorstHpLoss, outcomeSeed } from '../src/systems/EventSystem';
import { countOf } from '../src/systems/InventorySystem';
import { validateGameState } from '../src/systems/SaveSchema';
import { SAVE_VERSION, parseSave } from '../src/systems/SaveSystem';
import { effectiveStats } from '../src/systems/StatsSystem';
import { placeEvents } from '../src/world/EventSpawner';
import { getTile, roomCenter, roomContains, type Room } from '../src/world/GameMap';
import { findPath } from '../src/world/Pathfinding';
import { eventChoice } from './sim/bots';
import { runBot } from './sim/simulate';
import { carrying, expectSavable, onlyLogged, withPlayer, type PlayerPatch } from './helpers/loadout';

/** Phase 4 step 2: random events (docs/PHASE4_PLAN.md 2, 8, 10). */

const T = EVENT_TUNING;
const choose = (state: GameState, option: EventOption): GameState => applyAction(state, { type: 'chooseEvent', option });

function eventRoomOf(state: GameState): Room {
  const room = state.map.rooms.find((r) => r.type === 'event');
  if (room === undefined) throw new Error('the map needs an event room');
  return room;
}

/** A playing state standing in the first event room with `kind` pending there (nothing else on the floor). */
function pending(seed: string, kind: EventKind, patch: PlayerPatch = {}): GameState {
  const base = createNewGame(seed);
  const room = eventRoomOf(base);
  const state: GameState = { ...base, events: [{ roomId: room.id, kind, resolved: false }], pendingEvent: { roomId: room.id, kind } };
  return withPlayer(state, { position: roomCenter(room), ...patch });
}

/** The first roll of a room's outcome stream decides every chance option. */
const firstRoll = (state: GameState): number =>
  new RandomGenerator(outcomeSeed(state.seed, state.floor, state.pendingEvent!.roomId)).int(1, 100);

/** A seed whose event room rolls a success (`true`) or a failure for a chance of `percent`. */
function seedWhere(kind: EventKind, percent: number, success: boolean): string {
  for (let i = 0; i < 500; i++) {
    const seed = `roll-${i}`;
    if ((firstRoll(pending(seed, kind)) <= percent) === success) return seed;
  }
  throw new Error('no seed found');
}

/** What a choice must never touch: it does not advance the turn and draws nothing from the run's RNG. */
function expectTurnKept(before: GameState, after: GameState): void {
  expect(after.turn).toBe(before.turn);
  expect(after.player.movesLeft).toBe(before.player.movesLeft);
  expect(after.player.attacksLeft).toBe(before.player.attacksLeft);
  expect(after.player.itemUsesLeft).toBe(before.player.itemUsesLeft);
  expect(after.rngState).toBe(before.rngState);
}

function expectResolved(before: GameState, after: GameState): void {
  expect(after.pendingEvent).toBeNull();
  expect(after.events.find((e) => e.roomId === before.pendingEvent!.roomId)!.resolved).toBe(true);
  expectTurnKept(before, after);
  expectSavable(after);
}

/** Level and experience after `xp` is granted to `state` (the experience rules decide level-ups, not this test). */
const afterXp = (state: GameState, xp: number) => {
  const { level, experience } = grantExperience(state, xp).state.player.stats;
  return { level, experience };
};
const levelAndXp = (state: GameState) => ({ level: state.player.stats.level, experience: state.player.stats.experience });

const gained = (before: GameState, after: GameState, item: ItemId) => countOf(after.player.inventory, item) - countOf(before.player.inventory, item);
const newItems = (before: GameState, after: GameState): ItemId[] =>
  after.player.inventory.flatMap((slot) => Array.from({ length: slot.count - countOf(before.player.inventory, slot.item) }, () => slot.item)).filter(Boolean);

describe('placement (2.1)', () => {
  it.each(['1', '2', '3', 'events-a', 'events-b'])('seed %s: one unresolved event per event room, kinds distinct while rooms ≤ 6', (seed) => {
    const run = startRun(seed);
    const rooms = run.map.rooms.filter((r) => r.type === 'event');
    expect(run.events.map((e) => e.roomId)).toEqual(rooms.map((r) => r.id).sort((a, b) => a - b));
    expect(run.events.every((e) => !e.resolved && EVENT_KINDS.includes(e.kind))).toBe(true);
    if (rooms.length <= EVENT_KINDS.length) expect(new Set(run.events.map((e) => e.kind)).size).toBe(rooms.length);
    expect(run.pendingEvent).toBeNull();
  });

  it('depends only on seed and floor, and leaves the run RNG alone', () => {
    const run = startRun('same-events');
    expect(run.events).toEqual(placeEvents('same-events', 1, run.map));
    expect(startRun('same-events').events).toEqual(run.events);
    expect(run.rngState).toBe(createNewGame('same-events').rngState);
  });

  it('a room count above six deals a second shuffled deck', () => {
    const base = createNewGame('many');
    const template = eventRoomOf(base);
    const map = { ...base.map, rooms: Array.from({ length: 8 }, (_, i) => ({ ...template, id: 100 + i })) };
    const events = placeEvents('many', 1, map);
    expect(events).toHaveLength(8);
    expect(new Set(events.slice(0, 6).map((e) => e.kind)).size).toBe(6);
  });

  it('createNewGame has no events', () => {
    expect(createNewGame('bare').events).toEqual([]);
  });
});

describe('trigger (2.1)', () => {
  /** startRun with the player one step outside the event room, the step that enters it, and the tile it enters. */
  function atDoor(seed: string): { state: GameState; action: GameAction; inside: { x: number; y: number } } {
    // Phase 4 step 4 (docs/PHASE4_PLAN.md section 11 item 2): startRun now also places the Boss, so `boss` is
    // cleared and `bossEncounter` is set back to 'none' too, otherwise the save validation fails because
    // boss.enemyId has no overseer.
    const run = { ...startRun(seed), enemies: [], nextEnemyId: 1, boss: null, bossEncounter: 'none' as const };
    const room = eventRoomOf(run);
    const path = findPath(run.map, run.player.position, roomCenter(room))!;
    const index = path.findIndex((p) => roomContains(room, p));
    const outside = index === 0 ? run.player.position : path[index - 1]!;
    const inside = path[index]!;
    const direction = (['up', 'down', 'left', 'right'] as const).find((d) => {
      const dx = { up: 0, down: 0, left: -1, right: 1 }[d];
      const dy = { up: -1, down: 1, left: 0, right: 0 }[d];
      return outside.x + dx === inside.x && outside.y + dy === inside.y;
    })!;
    return { state: withPlayer(run, { position: outside }), action: { type: 'move', direction }, inside };
  }

  it('the move into the room opens the event, after picking up what lies there, for one point of movement', () => {
    const { state, action, inside } = atDoor('trigger');
    const withItem: GameState = { ...state, groundItems: [{ id: 1, item: 'medkit', position: inside }], nextItemId: 2 };
    const after = applyAction(withItem, action);
    const event = after.events.find((e) => e.roomId === eventRoomOf(after).id)!;
    expect(after.pendingEvent).toEqual({ roomId: event.roomId, kind: event.kind });
    expect(countOf(after.player.inventory, 'medkit')).toBe(1);
    expect(after.groundItems).toEqual([]);
    expect(after.player.movesLeft).toBe(withItem.player.movesLeft - 1);
    expect(after.log.slice(-2).map((l) => l.message)).toEqual(['撿到 Medkit。', `發現事件：${EVENT_DEFS[event.kind].title}。`]);
    expectSavable(after);
  });

  it('a resolved room never opens again: not on the next step inside, not after leaving and coming back', () => {
    const { state, action } = atDoor('again');
    const opened = applyAction(state, action);
    const done = choose(opened, 'C');
    expect(done.pendingEvent).toBeNull();
    const back: GameAction = { type: 'move', direction: action.type === 'move' ? ({ up: 'down', down: 'up', left: 'right', right: 'left' } as const)[action.direction] : 'up' };
    const left = applyAction(done, back);
    const returned = applyAction(left, action);
    expect(left.pendingEvent).toBeNull();
    expect(returned.pendingEvent).toBeNull();
    expect(returned.player.position).toEqual(opened.player.position);
  });
});

describe('blocking (2.1, 8): only chooseEvent is accepted while an event is pending', () => {
  const blocked: GameAction[] = [
    { type: 'move', direction: 'up' },
    { type: 'attack', targetId: 1 },
    { type: 'useItem', item: 'medkit' },
    { type: 'equip', item: 'plasma-pistol' },
    { type: 'unequip', slot: 'weapon' },
    { type: 'useSkill', skill: 'power-strike' },
    { type: 'chooseSkill', skill: 'power-strike' },
    { type: 'endTurn' },
  ];
  it.each(blocked)('$type is refused with one log line and nothing else changes', (action) => {
    const state = carrying(pending('block', 'power-failure'), ['medkit', 'plasma-pistol']);
    const after = applyAction(state, action);
    expect(onlyLogged(state, after)).toBe(true);
    expect(after.log.at(-1)!.message).toBe('請先處理事件。');
  });

  it('chooseEvent without a pending event is refused the same way', () => {
    const state = createNewGame('nothing');
    const after = choose(state, 'A');
    expect(onlyLogged(state, after)).toBe(true);
    expect(after.log.at(-1)!.message).toBe('目前沒有待處理的事件。');
  });
});

describe('unusable options (2.2): refused with the engine reason, only a log line added', () => {
  const cases: Array<[EventKind, EventOption, PlayerPatch]> = [
    ['power-failure', 'A', { stats: { energy: T.powerFailure.repairEnergy - 1 } }],
    ['trapped-survivor', 'A', {}],
    ['rogue-turret', 'A', { stats: { energy: T.rogueTurret.hackEnergy - 1 } }],
    ['ai-malfunction', 'A', { stats: { energy: T.aiMalfunction.rebootEnergy - 1 } }],
  ];
  it.each(cases)('%s %s', (kind, option, patch) => {
    const state = pending('refuse', kind, patch);
    const reason = eventRefusal(state, option);
    expect(reason).not.toBeNull();
    const after = choose(state, option);
    expect(onlyLogged(state, after)).toBe(true);
    expect(after.log.at(-1)!.message).toBe(reason);
  });

  it('every other option is usable', () => {
    for (const kind of EVENT_KINDS) {
      for (const option of EVENT_OPTIONS) {
        const disabled = cases.some(([k, o]) => k === kind && o === option);
        if (!disabled) expect(eventRefusal(pending('ok', kind), option), `${kind} ${option}`).toBeNull();
      }
    }
  });

  it('with exactly enough energy or one medkit, the option is usable', () => {
    expect(eventRefusal(pending('e', 'power-failure', { stats: { energy: T.powerFailure.repairEnergy } }), 'A')).toBeNull();
    expect(eventRefusal(carrying(pending('m', 'trapped-survivor'), ['medkit']), 'A')).toBeNull();
  });
});

describe('outcomes of every option (2.2), numbers from EVENT_TUNING', () => {
  it('power-failure A: spends energy, gains oxygen up to the maximum', () => {
    const state = pending('pf', 'power-failure', { stats: { oxygen: 30 } });
    const after = choose(state, 'A');
    expect(after.player.stats.energy).toBe(state.player.stats.energy - T.powerFailure.repairEnergy);
    expect(after.player.stats.oxygen).toBe(30 + T.powerFailure.repairOxygen);
    expect(choose(pending('pf', 'power-failure'), 'A').player.stats.oxygen).toBe(state.player.stats.maxOxygen);
    expectResolved(state, after);
  });

  it('power-failure B: damage ignoring defense, energy cells', () => {
    const state = withPlayer(pending('pf', 'power-failure'), { equipment: { armor: 'heavy-armor' } });
    const after = choose(state, 'B');
    expect(effectiveStats(state.player).defense).toBeGreaterThan(0);
    expect(after.player.stats.hp).toBe(state.player.stats.hp - T.powerFailure.scrapDamage);
    expect(gained(state, after, 'energy-cell')).toBe(T.powerFailure.scrapCells);
    expectResolved(state, after);
  });

  it('trapped-survivor A: one medkit spent, one piece of equipment, experience', () => {
    const state = carrying(pending('ts', 'trapped-survivor'), [['medkit', 2]]);
    const after = choose(state, 'A');
    expect(gained(state, after, 'medkit')).toBe(-1);
    const got = newItems(state, after);
    expect(got).toHaveLength(1);
    expect(EQUIPMENT_IDS).toContain(got[0]);
    expect(levelAndXp(after)).toEqual(afterXp(state, T.trappedSurvivor.rescueXp));
    expectResolved(state, after);
  });

  it('trapped-survivor B: oxygen canisters, no experience', () => {
    const state = pending('ts', 'trapped-survivor');
    const after = choose(state, 'B');
    expect(gained(state, after, 'oxygen-canister')).toBe(T.trappedSurvivor.lootCanisters);
    expect(after.player.stats.experience).toBe(0);
    expectResolved(state, after);
  });

  it('rogue-turret A, success side: energy spent, experience, no damage', () => {
    const state = pending(seedWhere('rogue-turret', T.rogueTurret.hackSuccessPercent, true), 'rogue-turret');
    const after = choose(state, 'A');
    expect(after.player.stats.energy).toBe(state.player.stats.energy - T.rogueTurret.hackEnergy);
    expect(levelAndXp(after)).toEqual(afterXp(state, T.rogueTurret.hackXp));
    // No damage: HP is exactly what the experience alone leaves (a level-up heals).
    expect(after.player.stats.hp).toBe(grantExperience(state, T.rogueTurret.hackXp).state.player.stats.hp);
    expectResolved(state, after);
  });

  it('rogue-turret A, failure side: energy spent, damage after defense, no experience', () => {
    const state = withPlayer(pending(seedWhere('rogue-turret', T.rogueTurret.hackSuccessPercent, false), 'rogue-turret'), {
      equipment: { armor: 'heavy-armor' },
    });
    const after = choose(state, 'A');
    expect(after.player.stats.hp).toBe(state.player.stats.hp - eventDamage(state, T.rogueTurret.hackFailDamage, false));
    expect(eventDamage(state, T.rogueTurret.hackFailDamage, false)).toBe(T.rogueTurret.hackFailDamage - effectiveStats(state.player).defense);
    expect(after.player.stats.experience).toBe(0);
    expectResolved(state, after);
  });

  it('rogue-turret B: damage, one weapon', () => {
    const state = pending('rt', 'rogue-turret');
    const after = choose(state, 'B');
    expect(after.player.stats.hp).toBe(state.player.stats.hp - eventDamage(state, T.rogueTurret.smashDamage, false));
    const got = newItems(state, after);
    expect(got).toHaveLength(1);
    expect(WEAPON_IDS).toContain(got[0]);
    expectResolved(state, after);
  });

  it('rogue-turret C: oxygen lost, never below 0', () => {
    const state = pending('rt', 'rogue-turret', { stats: { oxygen: 40 } });
    expect(choose(state, 'C').player.stats.oxygen).toBe(40 - T.rogueTurret.detourOxygen);
    const low = pending('rt', 'rogue-turret', { stats: { oxygen: 3 } });
    expect(choose(low, 'C').player.stats.oxygen).toBe(0);
    expectResolved(state, choose(state, 'C'));
  });

  it('mystery-lab A, success side: max HP and HP up', () => {
    const state = pending(seedWhere('mystery-lab', T.mysteryLab.serumPercent, true), 'mystery-lab', { stats: { hp: 20 } });
    const after = choose(state, 'A');
    expect(after.player.stats.maxHp).toBe(state.player.stats.maxHp + T.mysteryLab.serumMaxHp);
    expect(after.player.stats.hp).toBe(20 + T.mysteryLab.serumMaxHp);
    expectResolved(state, after);
  });

  it('mystery-lab A, failure side: damage, max HP unchanged', () => {
    const state = pending(seedWhere('mystery-lab', T.mysteryLab.serumPercent, false), 'mystery-lab');
    const after = choose(state, 'A');
    expect(after.player.stats.maxHp).toBe(state.player.stats.maxHp);
    expect(after.player.stats.hp).toBe(state.player.stats.hp - eventDamage(state, T.mysteryLab.serumDamage, false));
    expectResolved(state, after);
  });

  it('mystery-lab B: one chip', () => {
    const state = pending('ml', 'mystery-lab');
    const got = newItems(state, choose(state, 'B'));
    expect(got).toHaveLength(1);
    expect(CHIP_IDS).toContain(got[0]);
  });

  it.each([true, false])('supply-crate A (trap %s): consumables, and damage only with the trap', (trapped) => {
    const state = pending(seedWhere('supply-crate', T.supplyCrate.trapPercent, trapped), 'supply-crate');
    const after = choose(state, 'A');
    const got = newItems(state, after);
    expect(got).toHaveLength(T.supplyCrate.openItems);
    for (const item of got) expect(CONSUMABLE_IDS).toContain(item);
    const damage = trapped ? eventDamage(state, T.supplyCrate.trapDamage, false) : 0;
    expect(after.player.stats.hp).toBe(state.player.stats.hp - damage);
    expectResolved(state, after);
  });

  it('supply-crate B: consumables, never damage', () => {
    for (const trapped of [true, false]) {
      const state = pending(seedWhere('supply-crate', T.supplyCrate.trapPercent, trapped), 'supply-crate');
      const after = choose(state, 'B');
      expect(newItems(state, after)).toHaveLength(T.supplyCrate.carefulItems);
      expect(after.player.stats.hp).toBe(state.player.stats.hp);
    }
  });

  it('ai-malfunction A: energy spent, ordinary enemies idle and forgetful, the boss and summons untouched', () => {
    const base = pending('ai', 'ai-malfunction');
    const far = { x: base.player.position.x, y: base.player.position.y };
    const tiles = base.map.tiles.flatMap((t, i) => (t === 'floor' ? [{ x: i % base.map.width, y: Math.floor(i / base.map.width) }] : []));
    const free = tiles.filter((p) => p.x !== far.x || p.y !== far.y);
    const chasing = { ...createEnemy('robot', 1, free[0]!), aiState: 'chase' as const, lastSeen: far };
    const guardian = { ...createEnemy('guardian', 2, free[1]!), aiState: 'search' as const, lastSeen: far, searchTurnsLeft: 2 };
    const state: GameState = { ...base, enemies: [chasing, guardian], nextEnemyId: 3 };
    const after = choose(state, 'A');
    expect(after.player.stats.energy).toBe(state.player.stats.energy - T.aiMalfunction.rebootEnergy);
    for (const enemy of after.enemies) expect(enemy).toMatchObject({ aiState: 'idle', lastSeen: null, searchTurnsLeft: 0 });
    expectResolved(state, after);
  });

  it('ai-malfunction B: a chasing ordinary drone on a free tile of the event room, experience', () => {
    const state = pending('ai', 'ai-malfunction');
    const after = choose(state, 'B');
    const drone = after.enemies.find((e) => e.id === state.nextEnemyId)!;
    expect(drone).toMatchObject({ kind: 'drone', aiState: 'chase', lastSeen: state.player.position, summoned: false });
    expect(roomContains(eventRoomOf(state), drone.position)).toBe(true);
    expect(getTile(state.map, drone.position)).toBe('floor');
    expect(drone.position).not.toEqual(state.player.position);
    expect(after.nextEnemyId).toBe(state.nextEnemyId + 1);
    expect(levelAndXp(after)).toEqual(afterXp(state, T.aiMalfunction.shutdownXp));
    expectResolved(state, after);
  });

  it('ai-malfunction B with no free tile: no drone, one log line, experience still granted', () => {
    const base = pending('ai-full', 'ai-malfunction');
    const room = eventRoomOf(base);
    const enemies = [];
    let id = 1;
    for (let y = room.y; y < room.y + room.h; y++) {
      for (let x = room.x; x < room.x + room.w; x++) {
        if (getTile(base.map, { x, y }) === 'floor' && (x !== base.player.position.x || y !== base.player.position.y)) {
          enemies.push(createEnemy('robot', id++, { x, y }));
        }
      }
    }
    const state: GameState = { ...base, enemies, nextEnemyId: id };
    const after = choose(state, 'B');
    expect(after.enemies).toHaveLength(enemies.length);
    expect(after.nextEnemyId).toBe(id);
    expect(after.log.some((l) => l.message === '沒有空位，Security Drone 沒有出現。')).toBe(true);
    expect(levelAndXp(after)).toEqual(afterXp(state, T.aiMalfunction.shutdownXp));
  });

  it.each(EVENT_KINDS)('%s C (or the no-cost option) changes nothing but the log and the event', (kind) => {
    if (kind === 'rogue-turret') return;
    const state = pending('c', kind);
    const after = choose(state, 'C');
    expect({ ...after, log: [], events: [], pendingEvent: null }).toEqual({ ...state, log: [], events: [], pendingEvent: null });
    expectResolved(state, after);
  });
});

describe('resolution order (2.1)', () => {
  // No option both deals damage and grants experience with today's EVENT_TUNING (every damaging branch has xp 0),
  // so this case cannot tell "death check before experience" from the reverse; it pins the lost state only.
  it('a lethal event death: lost to the event, experience and level unchanged, no skill offer', () => {
    const probe = pending(seedWhere('rogue-turret', T.rogueTurret.hackSuccessPercent, false), 'rogue-turret');
    const lethal = eventDamage(probe, T.rogueTurret.hackFailDamage, false);
    const state = withPlayer(probe, { stats: { hp: lethal, experience: xpToNext(1) - 1 } });
    const after = choose(state, 'A');
    expect(after.status).toBe('lost');
    expect(after.lostReason).toBe('event');
    expect(after.player.stats.hp).toBe(0);
    expect(after.player.stats.experience).toBe(state.player.stats.experience);
    expect(after.player.stats.level).toBe(1);
    expect(after.player.skillOffer).toBeNull();
    expect(after.pendingEvent).toBeNull();
    expect(validateGameState(after)).toBeNull();
    expect(after.log.at(-1)!.message).toBe('你在事件中喪命了……');
  });

  it('one point of HP above lethal survives the same failure', () => {
    const probe = pending(seedWhere('rogue-turret', T.rogueTurret.hackSuccessPercent, false), 'rogue-turret');
    const lethal = eventDamage(probe, T.rogueTurret.hackFailDamage, false);
    expect(choose(withPlayer(probe, { stats: { hp: lethal + 1 } }), 'A').status).toBe('playing');
  });

  it('experience that levels up opens the skill offer only after the event is closed', () => {
    const state = pending(seedWhere('rogue-turret', T.rogueTurret.hackSuccessPercent, true), 'rogue-turret', {
      stats: { experience: xpToNext(1) - 1 },
    });
    const after = choose(state, 'A');
    expect(after.player.stats.level).toBe(2);
    expect(after.pendingEvent).toBeNull();
    expect(after.player.skillOffer).not.toBeNull();
    expect(validateGameState(after)).toBeNull();
  });

  it('items that do not fit land on the player tile with new ids', () => {
    const full = carrying(pending('full', 'power-failure'), [
      'plasma-pistol', 'assault-rifle', 'railgun', 'light-armor', 'heavy-armor', 'energy-shield', 'damage-boost', 'medkit',
    ]);
    const after = choose(full, 'B');
    const dropped = after.groundItems.filter((g) => g.position.x === full.player.position.x && g.position.y === full.player.position.y);
    expect(dropped.map((g) => g.item)).toEqual(Array.from({ length: T.powerFailure.scrapCells }, () => 'energy-cell'));
    expect(dropped.map((g) => g.id)).toEqual(dropped.map((_, i) => full.nextItemId + i));
    expect(after.nextItemId).toBe(full.nextItemId + T.powerFailure.scrapCells);
    expectSavable(after);
  });
});

describe('no repeated rewards (10, adversarial)', () => {
  it('saving and loading while pending, the same option gives the same result bit for bit', () => {
    for (const [kind, option] of [['rogue-turret', 'A'], ['supply-crate', 'A'], ['trapped-survivor', 'A'], ['mystery-lab', 'A']] as const) {
      const state = carrying(pending(`save-${kind}`, kind), ['medkit']);
      const parsed = parseSave(JSON.stringify({ version: SAVE_VERSION, savedAt: 1, state }));
      if (parsed.kind !== 'ok') throw new Error('must load');
      expect(choose(parsed.state, option)).toEqual(choose(state, option));
    }
  });

  it('a resolved event cannot be answered twice', () => {
    const once = choose(pending('twice', 'trapped-survivor'), 'B');
    const twice = choose(once, 'B');
    expect(onlyLogged(once, twice)).toBe(true);
    expect(countOf(twice.player.inventory, 'oxygen-canister')).toBe(T.trappedSurvivor.lootCanisters);
  });
});

describe('the bots answer events from the worst case, never from the real outcome (9.1)', () => {
  it('two rooms with opposite hack results get the same choice', () => {
    const win = pending(seedWhere('rogue-turret', T.rogueTurret.hackSuccessPercent, true), 'rogue-turret');
    const lose = pending(seedWhere('rogue-turret', T.rogueTurret.hackSuccessPercent, false), 'rogue-turret');
    for (const bot of ['looter', 'fighter'] as const) {
      for (const hp of [10, 20, 30]) {
        const a = eventChoice(withPlayer(win, { stats: { hp } }), bot);
        const b = eventChoice(withPlayer(lose, { stats: { hp } }), bot);
        expect(a, `${bot} hp ${hp}`).toEqual(b);
      }
    }
  });

  it('the explorer always takes C', () => {
    for (const kind of EVENT_KINDS) expect(eventChoice(pending('x', kind), 'explorer')).toEqual({ type: 'chooseEvent', option: 'C' });
  });

  it('looter and fighter take A when its worst case leaves half their HP, else B, else C', () => {
    const full = pending('bot', 'rogue-turret');
    const { maxHp } = full.player.stats;
    const half = Math.ceil(maxHp / 2);
    const hackLoss = eventWorstHpLoss(full, 'rogue-turret', 'A');
    const smashLoss = eventWorstHpLoss(full, 'rogue-turret', 'B');
    expect(eventChoice(withPlayer(full, { stats: { hp: half + hackLoss } }), 'looter')).toEqual({ type: 'chooseEvent', option: 'A' });
    expect(eventChoice(withPlayer(full, { stats: { hp: half + hackLoss - 1 } }), 'looter')).toEqual({
      type: 'chooseEvent',
      option: half + hackLoss - 1 - half >= smashLoss ? 'B' : 'C',
    });
    expect(eventChoice(withPlayer(full, { stats: { hp: half + smashLoss - 1, energy: 0 } }), 'fighter')).toEqual({ type: 'chooseEvent', option: 'C' });
    expect(eventChoice(withPlayer(full, { stats: { hp: maxHp, energy: 0 } }), 'fighter')).toEqual({ type: 'chooseEvent', option: 'B' });
  });

  it('no pending event, no answer', () => {
    expect(eventChoice(createNewGame('none'), 'looter')).toBeNull();
  });
});

describe('whole runs with events (11 item 4: the bots handle every event they meet)', () => {
  it.each(['1', '2', '3', '4', '5', '6'])('seed %s: every step savable, no step left waiting on an event', (seed) => {
    for (const bot of ['explorer', 'looter', 'fighter'] as const) {
      let opened = 0;
      const result = runBot(seed, bot, {
        onStep: (state) => {
          if (state.pendingEvent !== null) opened += 1;
          expect(validateGameState(state)).toBeNull();
        },
      });
      expect(result.final.pendingEvent).toBeNull();
      expect(result.outcome === 'stuck' || result.outcome === 'turn-limit', `${seed} ${bot} ${result.outcome}`).toBe(false);
      expect(opened).toBeGreaterThanOrEqual(0);
    }
  });

  it('across seeds 1..30 the bots open and answer events', () => {
    let answered = 0;
    for (let i = 1; i <= 30; i++) {
      const result = runBot(String(i), 'looter');
      answered += result.final.events.filter((e) => e.resolved).length;
    }
    expect(answered).toBeGreaterThan(0);
  });
});
