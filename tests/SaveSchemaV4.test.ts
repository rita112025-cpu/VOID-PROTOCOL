import { describe, expect, it } from 'vitest';
import { createNewGame } from '../src/core/GameEngine';
import type { GameState } from '../src/core/GameState';
import type { Position } from '../src/core/geometry';
import { createEnemy, type Enemy } from '../src/entities/Enemy';
import { defeatPlayer } from '../src/systems/DefeatSystem';
import { BOSS_LIMITS, validateGameState } from '../src/systems/SaveSchema';
import { SAVE_VERSION, parseSave } from '../src/systems/SaveSystem';
import { getRoom, getTile, type Room } from '../src/world/GameMap';

/**
 * Save format v4 (docs/PHASE4_PLAN.md 7.3): events, the pending event, the boss
 * and summoned enemies. Each corrupt case breaks exactly one rule of an
 * otherwise valid state; the valid cases sit on the edges of those rules.
 */

type Unsafe = Record<string, unknown>;
const as = (value: unknown): Unsafe => value as Unsafe;

const SEED = 'schema-v4';

/** Free floor tiles of a room (not the player's tile, not taken by an enemy), in reading order. */
function freeTiles(state: GameState, room: Room): Position[] {
  const taken = new Set([state.player.position, ...state.enemies.map((e) => e.position)].map((p) => `${p.x},${p.y}`));
  const tiles: Position[] = [];
  for (let y = room.y; y < room.y + room.h; y++) {
    for (let x = room.x; x < room.x + room.w; x++) {
      if (getTile(state.map, { x, y }) === 'floor' && !taken.has(`${x},${y}`)) tiles.push({ x, y });
    }
  }
  return tiles;
}

function eventRoom(state: GameState): Room {
  const room = state.map.rooms.find((r) => r.type === 'event');
  if (room === undefined) throw new Error('the test map needs an event room');
  return room;
}

function addEnemy(state: GameState, enemy: Enemy): GameState {
  return { ...state, enemies: [...state.enemies, enemy], nextEnemyId: enemy.id + 1 };
}

/** A valid playing state with one unresolved event and the boss on the map in phase 1. */
function spawnedBoss(): GameState {
  const base = createNewGame(SEED);
  const withEvent: GameState = { ...base, events: [{ roomId: eventRoom(base).id, kind: 'power-failure', resolved: false }] };
  const tile = freeTiles(withEvent, getRoom(base.map, base.map.bossRoomId))[0]!;
  const overseer = createEnemy('overseer', withEvent.nextEnemyId, tile);
  return {
    ...addEnemy(withEvent, overseer),
    bossEncounter: 'spawned',
    boss: { enemyId: overseer.id, phase: 1, telegraph: null, summonTimer: 0, overloadTimer: 0, dormant: true },
  };
}

/** The spawned boss plus `count` summoned drones in the boss room. */
function withSummons(count: number, state: GameState = spawnedBoss()): GameState {
  let next = state;
  for (let i = 0; i < count; i++) {
    const tile = freeTiles(next, getRoom(next.map, next.map.bossRoomId))[0]!;
    next = addEnemy(next, { ...createEnemy('drone', next.nextEnemyId, tile), summoned: true });
  }
  return next;
}

/** The player's tile and free start-room tiles, as many as asked: a telegraph of that size on floor tiles. */
function crossTiles(state: GameState, count: number): Position[] {
  const tiles = freeTiles(state, getRoom(state.map, state.map.startRoomId));
  return [state.player.position, ...tiles].slice(0, count);
}

const overseerOf = (state: GameState): Enemy => state.enemies.find((e) => e.kind === 'overseer')!;

/** Valid states on the edges of the v4 rules. */
const VALID: Array<[string, () => GameState]> = [
  ['a bare createNewGame floor (no events, bossEncounter none)', () => createNewGame(SEED)],
  ['a spawned, dormant boss with an unresolved event', spawnedBoss],
  ['the overseer with speed 0 and range 0', () => {
    const s = spawnedBoss();
    const o = overseerOf(s);
    expect([o.speed, o.range]).toEqual([0, 0]);
    return s;
  }],
  ['two summoned drones while the boss is spawned (the limit)', () => withSummons(BOSS_LIMITS.summoned)],
  ['a pending event matching an unresolved event', () => {
    const s = spawnedBoss();
    return { ...s, pendingEvent: { roomId: s.events[0]!.roomId, kind: s.events[0]!.kind } };
  }],
  ['a resolved event', () => {
    const s = spawnedBoss();
    return { ...s, events: [{ ...s.events[0]!, resolved: true }] };
  }],
  ["'none' with floorBossDefeated true (tests set the flag by hand)", () => ({ ...createNewGame(SEED), floorBossDefeated: true })],
  ["'pending' with floorBossDefeated false", () => ({ ...createNewGame(SEED), bossEncounter: 'pending' })],
  ["'pending' with floorBossDefeated true", () => ({ ...createNewGame(SEED), bossEncounter: 'pending', floorBossDefeated: true })],
  ["'defeated' with floorBossDefeated true", () => ({ ...createNewGame(SEED), bossEncounter: 'defeated', floorBossDefeated: true })],
  ['phase 3 with both timers at the upper limit', () => {
    const s = spawnedBoss();
    return { ...s, boss: { ...s.boss!, phase: 3, summonTimer: BOSS_LIMITS.timer.max, overloadTimer: BOSS_LIMITS.timer.max, dormant: false } };
  }],
  ['a telegraph of 1 tile', () => {
    const s = spawnedBoss();
    return { ...s, boss: { ...s.boss!, telegraph: crossTiles(s, 1) } };
  }],
  ['a telegraph of 5 tiles', () => {
    const s = spawnedBoss();
    return { ...s, boss: { ...s.boss!, telegraph: crossTiles(s, 5) } };
  }],
  ["a run lost to an event (lostReason 'event')", () => defeatPlayer(createNewGame(SEED), 'event')],
];

/** Each case breaks exactly one rule; every one must be reported as corrupt. */
const CORRUPT: Array<[string, () => GameState]> = [
  ['events is missing', () => {
    const s = spawnedBoss();
    delete as(s).events;
    return s;
  }],
  ['an event in a room that is not an event room', () => {
    const s = spawnedBoss();
    return { ...s, events: [{ ...s.events[0]!, roomId: s.map.startRoomId }] };
  }],
  ['an event in a room that does not exist', () => {
    const s = spawnedBoss();
    return { ...s, events: [{ ...s.events[0]!, roomId: 9999 }] };
  }],
  ['two events in the same room', () => {
    const s = spawnedBoss();
    return { ...s, events: [s.events[0]!, { ...s.events[0]!, kind: 'mystery-lab' }] };
  }],
  ['an unknown event kind', () => {
    const s = spawnedBoss();
    as(s.events[0]).kind = 'party';
    return s;
  }],
  ['resolved is not a boolean', () => {
    const s = spawnedBoss();
    as(s.events[0]).resolved = 0;
    return s;
  }],
  ['a pending event with no event in that room', () => {
    const s = spawnedBoss();
    return { ...s, events: [], pendingEvent: { roomId: eventRoom(s).id, kind: 'power-failure' } };
  }],
  ['a pending event for a resolved event', () => {
    const s = spawnedBoss();
    return { ...s, events: [{ ...s.events[0]!, resolved: true }], pendingEvent: { roomId: s.events[0]!.roomId, kind: 'power-failure' } };
  }],
  ['a pending event of another kind than the room holds', () => {
    const s = spawnedBoss();
    return { ...s, pendingEvent: { roomId: s.events[0]!.roomId, kind: 'mystery-lab' } };
  }],
  ['a pending event on a lost run', () => {
    const s = defeatPlayer(spawnedBoss(), 'enemy');
    return { ...s, pendingEvent: { roomId: s.events[0]!.roomId, kind: 'power-failure' } };
  }],
  ['a pending event and a skill offer at the same time', () => {
    const s = spawnedBoss();
    return {
      ...s,
      pendingEvent: { roomId: s.events[0]!.roomId, kind: 'power-failure' },
      player: { ...s.player, skillPicks: 1, skillOffer: ['power-strike'] },
    };
  }],
  ['summoned is missing on an enemy', () => {
    const s = spawnedBoss();
    delete as(s.enemies[0]).summoned;
    return s;
  }],
  ['a summoned enemy that is not a drone', () => {
    const s = spawnedBoss();
    const tile = freeTiles(s, getRoom(s.map, s.map.bossRoomId))[0]!;
    return addEnemy(s, { ...createEnemy('robot', s.nextEnemyId, tile), summoned: true });
  }],
  ['three summoned drones', () => withSummons(BOSS_LIMITS.summoned + 1)],
  ['a summoned drone without a spawned boss', () => {
    const s = createNewGame(SEED);
    const tile = freeTiles(s, getRoom(s.map, s.map.startRoomId))[0]!;
    return addEnemy(s, { ...createEnemy('drone', 1, tile), summoned: true });
  }],
  ['two overseers', () => {
    const s = spawnedBoss();
    const tile = freeTiles(s, getRoom(s.map, s.map.bossRoomId))[0]!;
    return addEnemy(s, createEnemy('overseer', s.nextEnemyId, tile));
  }],
  ["an overseer while 'pending'", () => ({ ...spawnedBoss(), bossEncounter: 'pending', boss: null })],
  ["an overseer while 'none'", () => ({ ...spawnedBoss(), bossEncounter: 'none', boss: null })],
  ["an overseer while 'defeated'", () => ({ ...spawnedBoss(), bossEncounter: 'defeated', floorBossDefeated: true, boss: null })],
  ["'spawned' without boss state", () => ({ ...spawnedBoss(), boss: null })],
  ["'spawned' without an overseer", () => {
    const s = spawnedBoss();
    return { ...s, enemies: s.enemies.filter((e) => e.kind !== 'overseer') };
  }],
  ["boss state while 'pending'", () => {
    const s = spawnedBoss();
    return { ...s, enemies: s.enemies.filter((e) => e.kind !== 'overseer'), bossEncounter: 'pending' };
  }],
  ['boss.enemyId pointing at another enemy', () => {
    const s = withSummons(1);
    return { ...s, boss: { ...s.boss!, enemyId: s.enemies.find((e) => e.summoned)!.id } };
  }],
  ['an unknown bossEncounter', () => ({ ...createNewGame(SEED), bossEncounter: 'later' as never })],
  ["'defeated' with floorBossDefeated false", () => ({ ...createNewGame(SEED), bossEncounter: 'defeated' })],
  ["'spawned' with floorBossDefeated true", () => ({ ...spawnedBoss(), floorBossDefeated: true })],
  ['boss phase 0', () => {
    const s = spawnedBoss();
    return { ...s, boss: { ...s.boss!, phase: 0 as never } };
  }],
  ['boss phase 4', () => {
    const s = spawnedBoss();
    return { ...s, boss: { ...s.boss!, phase: 4 as never } };
  }],
  ['summonTimer −1', () => {
    const s = spawnedBoss();
    return { ...s, boss: { ...s.boss!, summonTimer: -1 } };
  }],
  ['summonTimer 100', () => {
    const s = spawnedBoss();
    return { ...s, boss: { ...s.boss!, summonTimer: BOSS_LIMITS.timer.max + 1 } };
  }],
  ['overloadTimer −1', () => {
    const s = spawnedBoss();
    return { ...s, boss: { ...s.boss!, overloadTimer: -1 } };
  }],
  ['overloadTimer 100', () => {
    const s = spawnedBoss();
    return { ...s, boss: { ...s.boss!, overloadTimer: BOSS_LIMITS.timer.max + 1 } };
  }],
  ['overloadTimer fractional', () => {
    const s = spawnedBoss();
    return { ...s, boss: { ...s.boss!, overloadTimer: 1.5 } };
  }],
  ['dormant is not a boolean', () => {
    const s = spawnedBoss();
    as(s.boss).dormant = 'yes';
    return s;
  }],
  ['a telegraph of 0 tiles', () => {
    const s = spawnedBoss();
    return { ...s, boss: { ...s.boss!, telegraph: [] } };
  }],
  ['a telegraph of 6 tiles', () => {
    const s = spawnedBoss();
    return { ...s, boss: { ...s.boss!, telegraph: crossTiles(s, 6) } };
  }],
  ['a telegraph tile out of bounds', () => {
    const s = spawnedBoss();
    return { ...s, boss: { ...s.boss!, telegraph: [{ x: s.map.width, y: 0 }] } };
  }],
  ['a telegraph naming the same tile twice', () => {
    const s = spawnedBoss();
    const [first, second] = crossTiles(s, 2);
    return { ...s, boss: { ...s.boss!, telegraph: [first!, second!, { ...first! }] } };
  }],
  ['a telegraph tile inside a wall', () => {
    const s = spawnedBoss();
    return { ...s, boss: { ...s.boss!, telegraph: [{ x: 0, y: 0 }] } };
  }],
  ['a drone with speed 0 (range valid): the 0 lower bound is only for the overseer', () => {
    const s = spawnedBoss();
    const tile = freeTiles(s, getRoom(s.map, s.map.bossRoomId))[0]!;
    const drone = createEnemy('drone', s.nextEnemyId, tile);
    return addEnemy(s, { ...drone, speed: 0 });
  }],
  ['a drone with range 0 (speed valid): the 0 lower bound is only for the overseer', () => {
    const s = spawnedBoss();
    const tile = freeTiles(s, getRoom(s.map, s.map.bossRoomId))[0]!;
    const drone = createEnemy('drone', s.nextEnemyId, tile);
    return addEnemy(s, { ...drone, range: 0 });
  }],
  ['the overseer with speed −1', () => {
    const s = spawnedBoss();
    overseerOf(s).speed = -1;
    return s;
  }],
  ['an unknown lostReason', () => ({ ...defeatPlayer(createNewGame(SEED), 'event'), lostReason: 'fall' as never })],
];

/** Which rule each corrupt case must trip. */
const REASON: Readonly<Record<string, string>> = {
  'events is missing': 'events is missing',
  'an event in a room that is not an event room': 'event room is not an event room',
  'an event in a room that does not exist': 'event room is not an event room',
  'two events in the same room': 'event room has two events',
  'an unknown event kind': 'event kind is unknown',
  'resolved is not a boolean': 'event resolved is invalid',
  'a pending event with no event in that room': 'pendingEvent has no unresolved event',
  'a pending event for a resolved event': 'pendingEvent has no unresolved event',
  'a pending event of another kind than the room holds': 'pendingEvent has no unresolved event',
  'a pending event on a lost run': 'pendingEvent is only possible while playing',
  'a pending event and a skill offer at the same time': 'pendingEvent and skillOffer cannot both be pending',
  'summoned is missing on an enemy': 'enemy summoned is invalid',
  'a summoned enemy that is not a drone': 'only a drone can be summoned',
  'three summoned drones': 'too many summoned enemies',
  'a summoned drone without a spawned boss': 'summoned enemies need a spawned boss',
  'two overseers': 'more than one overseer',
  "an overseer while 'pending'": 'an overseer needs a spawned boss',
  "an overseer while 'none'": 'an overseer needs a spawned boss',
  "an overseer while 'defeated'": 'an overseer needs a spawned boss',
  "'spawned' without boss state": 'a spawned boss needs boss state',
  "'spawned' without an overseer": 'boss.enemyId does not match the overseer',
  "boss state while 'pending'": 'boss must be null unless spawned',
  'boss.enemyId pointing at another enemy': 'boss.enemyId does not match the overseer',
  'an unknown bossEncounter': 'bossEncounter is unknown',
  "'defeated' with floorBossDefeated false": 'a defeated boss needs floorBossDefeated',
  "'spawned' with floorBossDefeated true": 'a spawned boss cannot be defeated already',
  'boss phase 0': 'boss.phase is invalid',
  'boss phase 4': 'boss.phase is invalid',
  'summonTimer −1': 'boss.summonTimer is invalid',
  'summonTimer 100': 'boss.summonTimer is invalid',
  'overloadTimer −1': 'boss.overloadTimer is invalid',
  'overloadTimer 100': 'boss.overloadTimer is invalid',
  'overloadTimer fractional': 'boss.overloadTimer is invalid',
  'dormant is not a boolean': 'boss.dormant is invalid',
  'a telegraph of 0 tiles': 'boss.telegraph is invalid',
  'a telegraph of 6 tiles': 'boss.telegraph is invalid',
  'a telegraph tile out of bounds': 'boss.telegraph is invalid',
  'a telegraph naming the same tile twice': 'boss.telegraph repeats a tile',
  'a telegraph tile inside a wall': 'boss.telegraph is invalid',
  'a drone with speed 0 (range valid): the 0 lower bound is only for the overseer': 'enemy speed is invalid',
  'a drone with range 0 (speed valid): the 0 lower bound is only for the overseer': 'enemy range is invalid',
  'the overseer with speed −1': 'enemy speed is invalid',
  'an unknown lostReason': 'lostReason is unknown',
};

const text = (state: GameState): string => JSON.stringify({ version: SAVE_VERSION, savedAt: 1, state });

describe('save format v4: valid states', () => {
  it.each(VALID)('%s is valid', (_name, make) => {
    expect(validateGameState(make())).toBeNull();
  });

  it.each(VALID)('%s survives a save round trip unchanged', (_name, make) => {
    const state = make();
    const parsed = parseSave(text(state));
    expect(parsed.kind).toBe('ok');
    if (parsed.kind !== 'ok') return;
    expect(parsed.migratedFrom).toBeNull();
    expect(parsed.state).toEqual(state);
  });

  it('the round trip covers every new field with a non-default value', () => {
    const states = VALID.map(([, make]) => make());
    expect(states.some((s) => s.events.length > 0)).toBe(true);
    expect(states.some((s) => s.pendingEvent !== null)).toBe(true);
    expect(states.some((s) => s.boss !== null && s.boss.telegraph !== null)).toBe(true);
    expect(new Set(states.map((s) => s.bossEncounter))).toEqual(new Set(['none', 'pending', 'spawned', 'defeated']));
    expect(states.some((s) => s.enemies.some((e) => e.summoned))).toBe(true);
    expect(states.some((s) => s.lostReason === 'event')).toBe(true);
  });
});

describe('save format v4: corrupt states', () => {
  it.each(CORRUPT)('%s', (name, make) => {
    const state = make();
    // The exact rule that rejects it, so a case cannot pass because of some other mistake in its setup.
    expect(validateGameState(state)).toBe(REASON[name]);
    const parsed = parseSave(text(state));
    expect(parsed.kind).toBe('corrupt');
  });
});
