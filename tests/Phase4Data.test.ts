import { describe, expect, it } from 'vitest';
import { applyAction, createNewGame } from '../src/core/GameEngine';
import { LOST_REASONS } from '../src/core/GameState';
import {
  ENEMY_DEFS,
  ENEMY_KINDS,
  SPAWN_WEIGHTS,
  SPECIAL_ENEMY_DEFS,
  SPECIAL_ENEMY_KINDS,
  enemyDef,
  isSpecialKind,
} from '../src/data/enemies';
import { EVENT_DEFS, EVENT_KINDS, EVENT_OPTIONS, EVENT_TUNING, isEventKind, type EventKind } from '../src/data/events';
import { createEnemy } from '../src/entities/Enemy';
import { defeatPlayer } from '../src/systems/DefeatSystem';
import { validateGameState } from '../src/systems/SaveSchema';
import { placeEvents } from '../src/world/EventSpawner';
import { findTile } from './helpers/enemyStates';

/** Phase 4 step 1: the special enemy table, the event table, and the new way to lose (docs/PHASE4_PLAN.md 2, 3, 4, 7). */

describe('special enemies sit in their own table (13.10)', () => {
  it('has exactly the Guardian and the Overseer, none of them an ordinary kind', () => {
    expect(SPECIAL_ENEMY_KINDS).toEqual(['guardian', 'overseer']);
    expect(Object.keys(SPECIAL_ENEMY_DEFS).sort()).toEqual([...SPECIAL_ENEMY_KINDS].sort());
    for (const kind of SPECIAL_ENEMY_KINDS) expect((ENEMY_KINDS as readonly string[]).includes(kind)).toBe(false);
  });

  it('leaves the ordinary kinds, their stats (D13) and the spawn weights as they were', () => {
    expect(ENEMY_KINDS).toEqual(['drone', 'robot', 'mutant', 'hunter']);
    expect(Object.keys(ENEMY_DEFS).sort()).toEqual([...ENEMY_KINDS].sort());
    expect(Object.keys(SPAWN_WEIGHTS).sort()).toEqual(['drone', 'mutant', 'robot']);
  });

  it('enemyDef returns the ordinary row for an ordinary kind and the special row for a special kind', () => {
    for (const kind of ENEMY_KINDS) expect(enemyDef(kind)).toBe(ENEMY_DEFS[kind]);
    for (const kind of SPECIAL_ENEMY_KINDS) expect(enemyDef(kind)).toBe(SPECIAL_ENEMY_DEFS[kind]);
  });

  it('isSpecialKind is true only for the two special kinds', () => {
    for (const kind of SPECIAL_ENEMY_KINDS) expect(isSpecialKind(kind)).toBe(true);
    for (const kind of [...ENEMY_KINDS, 'boss', '', null, 3]) expect(isSpecialKind(kind)).toBe(false);
  });

  it('the starting values of the plan (3.2 and 4.1)', () => {
    // Step 6 balance (approved 2026-12-12): Guardian hp 30 -> 25, attack 7 -> 6;
    // adjustment package 3: defense 3 -> 2.
    expect(SPECIAL_ENEMY_DEFS.guardian).toMatchObject({ hp: 25, attack: 6, defense: 2, speed: 2, range: 1, cooldown: 0, senseMode: 'sight', senseRange: 6, xpReward: 20 });
    expect(SPECIAL_ENEMY_DEFS.overseer).toMatchObject({ hp: 90, defense: 3, speed: 0, range: 0, xpReward: 0 });
  });

  it.each(SPECIAL_ENEMY_KINDS)('createEnemy makes a full-health, idle, not summoned %s from its row', (kind) => {
    const def = SPECIAL_ENEMY_DEFS[kind];
    const enemy = createEnemy(kind, 5, { x: 2, y: 3 });
    expect(enemy).toMatchObject({ id: 5, kind, hp: def.hp, maxHp: def.hp, attack: def.attack, defense: def.defense, speed: def.speed, range: def.range });
    expect(enemy).toMatchObject({ aiState: 'idle', lastSeen: null, searchTurnsLeft: 0, cooldownLeft: 0, summoned: false });
  });
});

describe('the event table (2.2)', () => {
  it('has six kinds, each with options A, B and C and a title', () => {
    expect(EVENT_KINDS).toHaveLength(6);
    expect(Object.keys(EVENT_DEFS).sort()).toEqual([...EVENT_KINDS].sort());
    for (const kind of EVENT_KINDS) {
      expect(EVENT_DEFS[kind].title.length).toBeGreaterThan(0);
      expect(Object.keys(EVENT_DEFS[kind].options)).toEqual([...EVENT_OPTIONS]);
    }
  });

  // The option texts are built from EVENT_TUNING; a number typed into a text by hand would go stale once the
  // balance process retunes it. Every tuned number must appear in its own event's texts.
  const TUNING_OF: Readonly<Record<EventKind, Readonly<Record<string, number>>>> = {
    'power-failure': EVENT_TUNING.powerFailure,
    'trapped-survivor': EVENT_TUNING.trappedSurvivor,
    'rogue-turret': EVENT_TUNING.rogueTurret,
    'mystery-lab': EVENT_TUNING.mysteryLab,
    'supply-crate': EVENT_TUNING.supplyCrate,
    'ai-malfunction': EVENT_TUNING.aiMalfunction,
  };

  it.each(EVENT_KINDS)('every tuned number of %s is shown in its option texts', (kind) => {
    const shown = new Set(
      EVENT_OPTIONS.flatMap((option) => EVENT_DEFS[kind].options[option].description.match(/\d+/g) ?? []).map(Number),
    );
    for (const [name, value] of Object.entries(TUNING_OF[kind])) expect(shown.has(value), `${kind}.${name} = ${value}`).toBe(true);
  });

  it('the power-failure repair text reads its numbers from EVENT_TUNING', () => {
    const { repairEnergy, repairOxygen } = EVENT_TUNING.powerFailure;
    expect(EVENT_DEFS['power-failure'].options.A.description).toBe(`花 ${repairEnergy} 能源，氧氣 +${repairOxygen}。`);
  });

  it('isEventKind is true only for the six kinds', () => {
    for (const kind of EVENT_KINDS) expect(isEventKind(kind)).toBe(true);
    for (const kind of ['party', '', null, 1]) expect(isEventKind(kind)).toBe(false);
  });
});

describe("a run lost to an event (13.1, lostReason 'event')", () => {
  it("is a lost reason", () => {
    expect(LOST_REASONS).toContain('event');
  });

  it("defeatPlayer(state, 'event') ends the run at 0 HP with its own log line", () => {
    const state = createNewGame('event-death');
    const lost = defeatPlayer(state, 'event');
    expect(lost.status).toBe('lost');
    expect(lost.lostReason).toBe('event');
    expect(lost.player.stats.hp).toBe(0);
    expect(lost.turn).toBe(state.turn);
    expect(lost.log.at(-1)).toEqual({ turn: state.turn, message: '你在事件中喪命了……' });
  });
});

describe('new runs start with the Phase 4 fields at their defaults', () => {
  it("createNewGame: no events, no pending event, no boss, bossEncounter 'none'", () => {
    const state = createNewGame('fields');
    expect(state.events).toEqual([]);
    expect(state.pendingEvent).toBeNull();
    expect(state.boss).toBeNull();
    expect(state.bossEncounter).toBe('none');
  });

  // Changed in step 2: the next floor now gets its own events (placeEvents). Was (step 1): `events` stayed [].
  it("entering the next floor resets them with the floor: the new floor's events, no boss, 'none'", () => {
    const base = createNewGame('fields-descend', 2);
    const eventRoom = base.map.rooms.find((room) => room.type === 'event')!;
    const onExit = {
      ...base,
      floorBossDefeated: true,
      bossEncounter: 'defeated' as const,
      events: [{ roomId: eventRoom.id, kind: 'mystery-lab' as const, resolved: true }],
      player: { ...base.player, position: findTile(base.map, 'exit') },
    };
    const next = applyAction(onExit, { type: 'endTurn' });
    expect(next.floor).toBe(2);
    expect(next.events).toEqual(placeEvents('fields-descend', 2, next.map));
    expect(next.events.every((event) => !event.resolved)).toBe(true);
    expect(next.pendingEvent).toBeNull();
    expect(next.boss).toBeNull();
    expect(next.bossEncounter).toBe('none');
    expect(next.floorBossDefeated).toBe(false);
    expect(validateGameState(next)).toBeNull();
  });
});
