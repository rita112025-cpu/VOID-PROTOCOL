import { describe, expect, it } from 'vitest';
import {
  BOSS_ACTIVATES_MESSAGE,
  BOSS_BLAST_INNER_DAMAGE,
  BOSS_BLAST_OUTER_DAMAGE,
  BOSS_DETONATE_MESSAGE,
  BOSS_DEFEATED_MESSAGE,
  BOSS_LOCK_MESSAGE,
  BOSS_MELEE_DAMAGE,
  BOSS_OVERLOAD_CYCLE,
  BOSS_SHOT_DAMAGE,
  BOSS_SUMMON_MESSAGE,
  HALVED_NOTE,
  bossPhaseFor,
  runEnemyPhase,
} from '../src/combat/CombatEngine';
import { applyAction, createNewGame, startRun } from '../src/core/GameEngine';
import type { BossState, GameState } from '../src/core/GameState';
import type { Position } from '../src/core/geometry';
import { SUFFOCATION_DAMAGE } from '../src/data/balance';import { createEnemy, type Enemy } from '../src/entities/Enemy';
import { validateGameState } from '../src/systems/SaveSchema';
import { spawnEnemies } from '../src/world/EnemySpawner';
import { getRoom, getTile, roomCenter, type GameMap } from '../src/world/GameMap';
import { BOSS_APPEARS_MESSAGE, NO_BOSS_TILE_MESSAGE, bossSpawnTile, placeBoss } from '../src/world/BossSpawner';
import { arena, corridor } from './helpers/arena';
import { mapWithRooms } from './helpers/asciiMap';
import { expectSavable, viaJson, withPlayer } from './helpers/loadout';

/** Phase 4 step 4: the final Boss CORE OVERSEER (docs/PHASE4_PLAN.md 4, 5, 6, 7, 10). */

const SEEDS = Array.from({ length: 200 }, (_, i) => String(i + 1));
const PHASE_2_LINE = 'CORE OVERSEER 進入第二階段。';
const PHASE_3_LINE = 'CORE OVERSEER 進入第三階段。';

const bossOf = (state: GameState): Enemy => {
  const boss = state.enemies.find((enemy) => enemy.kind === 'overseer');
  if (boss === undefined) throw new Error('no overseer');
  return boss;
};
const summonCount = (state: GameState): number => state.enemies.filter((enemy) => enemy.summoned).length;
const countLines = (state: GameState, message: string): number => state.log.filter((entry) => entry.message === message).length;

/** Open 9x7 map: start room top-left, boss room bottom-right, clear lines of sight everywhere. */
function openMap(): GameMap {
  return {
    ...mapWithRooms(
      ['#########', '#.......#', '#.......#', '#.......#', '#.......#', '#.......#', '#########'],
      [
        { x: 1, y: 1, w: 2, h: 2, type: 'start' },
        { x: 6, y: 4, w: 2, h: 2, type: 'boss' },
      ],
    ),
    startRoomId: 0,
    bossRoomId: 1,
    exitRoomId: 0,
  };
}

/** Two rooms split by a wall column at x = 5: no line of sight across it. */
function walledMap(): GameMap {
  return {
    ...mapWithRooms(
      ['###########', '#....#....#', '#....#....#', '#....#....#', '#....#....#', '#....#....#', '###########'],
      [
        { x: 1, y: 1, w: 3, h: 5, type: 'start' },
        { x: 7, y: 1, w: 3, h: 5, type: 'boss' },
      ],
    ),
    startRoomId: 0,
    bossRoomId: 1,
    exitRoomId: 0,
  };
}

/** A map from ASCII rows, with a 1x1 start room at (1, 1) and a 1x1 boss room at the bottom-right floor tile. */
function roomMap(rows: string[]): GameMap {
  return {
    ...mapWithRooms(rows, [
      { x: 1, y: 1, w: 1, h: 1, type: 'start' },
      { x: rows[0]!.length - 2, y: rows.length - 2, w: 1, h: 1, type: 'boss' },
    ]),
    startRoomId: 0,
    bossRoomId: 1,
    exitRoomId: 0,
  };
}

/** A valid state on `map` with the player at `playerPos` (and nothing else), checked to be savable. */
function onMap(map: GameMap, playerPos: Position): GameState {
  const base = createNewGame('boss');
  return expectSavable({ ...base, map, player: { ...base.player, position: { ...playerPos } } });
}

/** `state` plus a dormant overseer on `position` (next free id), checked to be savable. */
function withBoss(state: GameState, position: Position, bossPatch: Partial<BossState> = {}, enemyPatch: Partial<Enemy> = {}): GameState {
  const overseer: Enemy = { ...createEnemy('overseer', state.nextEnemyId, position), ...enemyPatch };
  return expectSavable({
    ...state,
    enemies: [...state.enemies, overseer],
    nextEnemyId: state.nextEnemyId + 1,
    bossEncounter: 'spawned',
    boss: { enemyId: overseer.id, phase: 1, telegraph: null, summonTimer: 0, overloadTimer: 0, dormant: true, ...bossPatch },
  });
}

/** `state` plus a summoned drone on `position` (next free id), checked to be savable. */
function addSummon(state: GameState, position: Position, hp = 8): GameState {
  const drone: Enemy = { ...createEnemy('drone', state.nextEnemyId, position), summoned: true, hp, maxHp: 8 };
  return expectSavable({ ...state, enemies: [...state.enemies, drone], nextEnemyId: state.nextEnemyId + 1 });
}

/** The cross the boss locks around `center`: the tile itself and its four neighbours, in a fixed order. */
const crossOf = (center: Position): Position[] => [
  center,
  { x: center.x, y: center.y - 1 },
  { x: center.x, y: center.y + 1 },
  { x: center.x - 1, y: center.y },
  { x: center.x + 1, y: center.y },
];

/** The cross around `center` on the open map, with wall tiles removed: what the boss actually locks. */
const openCross = (center: Position): Position[] =>
  crossOf(center).filter((tile) => getTile(openMap(), tile) === 'floor');

/** An awake boss on the open map, the player at `playerPos`, the boss at the boss room's centre. */
function openFight(playerPos: Position, bossPatch: Partial<BossState> = {}, enemyPatch: Partial<Enemy> = {}): GameState {
  const map = openMap();
  const bossPos = roomCenter(getRoom(map, map.bossRoomId));
  return withBoss(onMap(map, playerPos), bossPos, { dormant: false, ...bossPatch }, enemyPatch);
}

const attack = (state: GameState, targetId: number): GameState => applyAction(state, { type: 'attack', targetId });
const endTurn = (state: GameState): GameState => applyAction(state, { type: 'endTurn' });
/** A player who can take many boss hits without dying (maxHp 900 is inside the save limits). */
const sturdy = (state: GameState): GameState => withPlayer(state, { stats: { hp: 900, maxHp: 900 } });

describe('generation and activation (4.1)', () => {
  it('startRun puts one dormant overseer in the boss room centre, after the Guardian, with no random draw (seeds 1..200)', () => {
    for (const seed of SEEDS) {
      const run = startRun(seed);
      const base = createNewGame(seed);
      const spawned = spawnEnemies(seed, 1, base.map, base.player.position);
      const overseers = run.enemies.filter((enemy) => enemy.kind === 'overseer');
      expect(overseers.length, `seed ${seed}`).toBe(1);
      const overseer = overseers[0]!;
      expect(overseer.position, `seed ${seed}`).toEqual(roomCenter(getRoom(run.map, run.map.bossRoomId)));
      expect(overseer, `seed ${seed}`).toEqual(createEnemy('overseer', overseer.id, overseer.position));
      expect(run.bossEncounter, `seed ${seed}`).toBe('spawned');
      expect(run.boss, `seed ${seed}`).toEqual({
        enemyId: overseer.id,
        phase: 1,
        telegraph: null,
        summonTimer: 0,
        overloadTimer: 0,
        dormant: true,
      });
      // The Boss is placed last, so the Guardian keeps its id and every ordinary enemy keeps its own.
      expect(run.enemies.at(-1), `seed ${seed}`).toBe(overseer);
      expect(overseer.id, `seed ${seed}`).toBe(spawned.nextEnemyId + 1);
      expect(run.nextEnemyId, `seed ${seed}`).toBe(spawned.nextEnemyId + 2);
      expect(run.rngState, `seed ${seed}`).toBe(base.rngState);
      expect(validateGameState(viaJson(run)), `seed ${seed}`).toBeNull();
    }
  });

  it('placeBoss puts it on the centre, or the nearest free tile (ties: smaller y, then smaller x)', () => {
    const map = openMap();
    const room = getRoom(map, map.bossRoomId);
    const center = roomCenter(room);
    expect(bossSpawnTile(map, [])).toEqual(center);
    // The centre taken: the two free room tiles one step away are (7, 4) and (6, 5); (7, 4) has the smaller y.
    expect(bossSpawnTile(map, [center])).toEqual({ x: center.x, y: center.y - 1 });
    // The centre and the tile above it taken: the nearest free tiles are (5, 5) and (7, 5); the smaller x wins.
    expect(bossSpawnTile(map, [center, { x: center.x, y: center.y - 1 }])).toEqual({ x: center.x - 1, y: center.y });
    // Every tile of the room taken: no tile.
    const taken: Position[] = [];
    for (let y = room.y; y < room.y + room.h; y++) for (let x = room.x; x < room.x + room.w; x++) taken.push({ x, y });
    expect(bossSpawnTile(map, taken)).toBeNull();
    const placed = placeBoss(map, { x: 1, y: 1 }, [], 1);
    expect(placed.enemyId).toBe(1);
    expect(placed.enemies).toEqual([createEnemy('overseer', 1, center)]);
    expect(placed.nextEnemyId).toBe(2);
    expect(placeBoss(map, { x: 1, y: 1 }, [], 1).enemyId).toBe(1);
    expect(placeBoss(map, { x: 1, y: 1 }, taken.map((pos, i) => createEnemy('drone', i + 1, pos)), taken.length + 1).enemyId).toBeNull();
  });

  it('a dormant boss does nothing while the player is far away and out of sight', () => {
    const map = openMap();
    const state = withBoss(onMap(map, { x: 1, y: 1 }), roomCenter(getRoom(map, map.bossRoomId)));
    // The player is far from the boss room (step 6 balance: activation is room-only).
    expect(runEnemyPhase(state)).toEqual(state);
    expect(state.rngState).toBe(runEnemyPhase(state).rngState);
  });

  it('standing in the boss room wakes it at the next enemy phase, and it acts in that same phase', () => {
    const map = openMap();
    const bossRoom = getRoom(map, map.bossRoomId);
    const playerPos = { x: bossRoom.x, y: bossRoom.y };
    const state = withBoss(onMap(map, playerPos), roomCenter(bossRoom));
    const after = runEnemyPhase(state);
    expect(after.boss!.dormant).toBe(false);
    expect(after.log.at(-2)!.message).toBe(BOSS_ACTIVATES_MESSAGE);
    expect(after.log.at(-1)!.message).toBe(BOSS_LOCK_MESSAGE);
    expect(after.boss!.telegraph).toEqual(crossOf(playerPos));
    expect(after.rngState).toBe(state.rngState);
  });

  // Step 6 balance (approved 2026-12-12): activation is room-only. It used to also wake
  // on sight within distance 8, which too often meant waking mid-Guardian-fight outside
  // the boss room; sight alone no longer wakes it at any distance.
  it('line of sight outside the boss room does not wake it, however close (step 6)', () => {
    // A long corridor: the boss at x = 10, the player at x = 2 is 8 away with clear sight.
    const long = roomMap(['##############', '#............#', '##############']);
    const near = withBoss(onMap(long, { x: 2, y: 1 }), { x: 10, y: 1 });
    expect(runEnemyPhase(near).boss!.dormant).toBe(true);
    expect(runEnemyPhase(near).log).toEqual(near.log);
    // Adjacent to the boss room door on the open map, in plain sight: still dormant.
    const map = openMap();
    const atDoor = withBoss(onMap(map, { x: 5, y: 5 }), roomCenter(getRoom(map, map.bossRoomId)));
    expect(runEnemyPhase(atDoor).boss!.dormant).toBe(true);
    // A wall between them: also dormant, as before.
    const walled = walledMap();
    const blocked = withBoss(onMap(walled, { x: 2, y: 3 }), { x: 8, y: 3 });
    expect(runEnemyPhase(blocked).boss!.dormant).toBe(true);
    expect(runEnemyPhase(blocked).log).toEqual(blocked.log);
  });

  // Step 6 review (point 1): "wake only when the player stands in the room" must not make a boss that is being shot
  // from outside harmless. A hit wakes it in the same action, so the boss answers in the next enemy phase.
  it('a hit from outside the room wakes the boss in the same action, and it acts in the next enemy phase', () => {
    const map = openMap();
    const bossPos = roomCenter(getRoom(map, map.bossRoomId));
    const outside = { x: 5, y: 5 };
    const dormant = sturdy(withPlayer(withBoss(onMap(map, outside), bossPos), { equipment: { weapon: 'railgun' } }));
    expect(dormant.boss!.dormant).toBe(true);
    const target = bossOf(dormant);

    const hit = attack(dormant, target.id);
    expect(bossOf(hit).hp).toBeLessThan(target.hp);
    expect(hit.boss!.dormant).toBe(false);
    expect(countLines(hit, BOSS_ACTIVATES_MESSAGE)).toBe(1);

    const answered = endTurn(hit);
    expect(answered.boss!.telegraph).not.toBeNull();
    expect(countLines(answered, BOSS_ACTIVATES_MESSAGE)).toBe(1);
  });

  it('a skill hit from outside the room wakes it too (Power Strike), and a wake-up is logged once', () => {
    const map = openMap();
    const bossPos = roomCenter(getRoom(map, map.bossRoomId));
    const state = sturdy(
      withPlayer(withBoss(onMap(map, { x: 5, y: 5 }), bossPos), {
        equipment: { weapon: 'railgun' },
        skills: [{ id: 'power-strike', level: 1 }],
        stats: { energy: 20 },
      }),
    );
    const hit = applyAction(state, { type: 'useSkill', skill: 'power-strike', targetId: bossOf(state).id });
    expect(bossOf(hit).hp).toBeLessThan(bossOf(state).hp);
    expect(hit.boss!.dormant).toBe(false);
    expect(countLines(hit, BOSS_ACTIVATES_MESSAGE)).toBe(1);
    const again = attack(hit, bossOf(hit).id);
    expect(countLines(again, BOSS_ACTIVATES_MESSAGE)).toBe(1);
  });

  it('activation happens once: a second enemy phase does not log it again', () => {
    // Step 6 balance: the player must stand in the boss room to wake it (was: sight within 8).
    const state = openFight({ x: 6, y: 4 }, { dormant: true });
    const first = runEnemyPhase(state);
    expect(countLines(first, BOSS_ACTIVATES_MESSAGE)).toBe(1);
    const second = runEnemyPhase(first);
    expect(countLines(second, BOSS_ACTIVATES_MESSAGE)).toBe(1);
    expect(second.boss!.dormant).toBe(false);
  });
});

describe('phase thresholds (4.2)', () => {
  it('the phase comes from the max-HP percentages, by whole-number arithmetic', () => {
    // maxHp 90 (the boss): above 60% is phase 1, above 30% is phase 2, the rest is phase 3.
    expect(bossPhaseFor(90, 90)).toBe(1);
    expect(bossPhaseFor(55, 90)).toBe(1);
    expect(bossPhaseFor(54, 90)).toBe(2);
    expect(bossPhaseFor(28, 90)).toBe(2);
    expect(bossPhaseFor(27, 90)).toBe(3);
    expect(bossPhaseFor(1, 90)).toBe(3);
    // The same formula on another max HP: it is the percentages, not fixed hit points.
    expect(bossPhaseFor(61, 100)).toBe(1);
    expect(bossPhaseFor(60, 100)).toBe(2);
    expect(bossPhaseFor(31, 100)).toBe(2);
    expect(bossPhaseFor(30, 100)).toBe(3);
  });

  it('a hit across a threshold changes the phase and writes one line for it', () => {
    // Boss at 60 HP (phase 1); attack 10 deals 7, leaving 53 HP, which is phase 2.
    const state = withPlayer(openFight({ x: 6, y: 5 }, {}, { hp: 60 }), { stats: { attack: 10 } });
    const after = attack(state, bossOf(state).id);
    expect(bossOf(after).hp).toBe(53);
    expect(after.boss!.phase).toBe(2);
    expect(after.boss!.summonTimer).toBe(0);
    expect(after.log.at(-1)!.message).toBe(PHASE_2_LINE);
    expect(validateGameState(viaJson(after))).toBeNull();
  });

  it('a phase never goes back: a hit that stays in phase 2 does not re-enter it', () => {
    // Boss at 40 HP in phase 2 with the summon timer at 0: the next action summons, so the timer
    // becomes 3 (step 6 adjustment package 3, approved 2026-12-12: summon cycle 3 -> 4 actions).
    let state = openFight({ x: 6, y: 5 }, { phase: 2, summonTimer: 0 }, { hp: 40 });
    state = sturdy(state);
    state = runEnemyPhase(state);
    expect(state.boss!.summonTimer).toBe(3);
    expect(summonCount(state)).toBe(1);
    // Another hit inside phase 2: attack 10 deals 7, halved to 3 while the summon lives (40 -> 37 HP).
    const after = withPlayer(state, { stats: { attack: 10 } });
    const hit = attack(after, bossOf(after).id);
    expect(bossOf(hit).hp).toBe(37);
    expect(hit.boss!.phase).toBe(2);
    expect(hit.boss!.summonTimer).toBe(3);
    expect(countLines(hit, PHASE_2_LINE)).toBe(0);
  });
});

describe('damage order (4.3)', () => {
  it('one hit from phase 1 straight to phase 3 applies both entries, in order', () => {
    // Boss at 60 HP with a lock already set; attack 40 deals 37, leaving 23 HP, which is phase 3.
    const locked = openCross({ x: 6, y: 5 });
    const state = withPlayer(openFight({ x: 6, y: 5 }, { telegraph: locked }, { hp: 60 }), { stats: { attack: 40 } });
    const after = attack(state, bossOf(state).id);
    expect(bossOf(after).hp).toBe(23);
    expect(after.boss!.phase).toBe(3);
    expect(after.boss!.summonTimer).toBe(0);
    expect(after.boss!.overloadTimer).toBe(4);
    expect(bossOf(after).defense).toBe(0);
    expect(after.boss!.telegraph).toBeNull();
    const lines = after.log.slice(state.log.length).map((entry) => entry.message);
    expect(lines).toEqual([
      expect.stringContaining('你攻擊 CORE OVERSEER，造成 37 點傷害'),
      PHASE_2_LINE,
      PHASE_3_LINE,
    ]);
    expect(validateGameState(viaJson(after))).toBeNull();
  });

  it('one killing hit from any phase triggers no entry effect and unlocks the exit', () => {
    // Boss at 5 HP in phase 1; attack 10 deals 7 and kills it outright.
    const state = withPlayer(openFight({ x: 6, y: 5 }, {}, { hp: 5 }), { stats: { attack: 10 } });
    const after = attack(state, bossOf(state).id);
    expect(after.enemies.some((enemy) => enemy.kind === 'overseer')).toBe(false);
    expect(after.boss).toBeNull();
    expect(after.bossEncounter).toBe('defeated');
    expect(after.floorBossDefeated).toBe(true);
    expect(countLines(after, PHASE_2_LINE)).toBe(0);
    expect(countLines(after, PHASE_3_LINE)).toBe(0);
    expect(after.log.at(-1)!.message).toBe(BOSS_DEFEATED_MESSAGE);
    // No experience, no drop, no level-up from the kill.
    expect(after.player.stats.experience).toBe(0);
    expect(after.player.stats.level).toBe(1);
    expect(after.groundItems).toEqual([]);
    expect(after.player.skillOffer).toBeNull();
    expect(validateGameState(viaJson(after))).toBeNull();
  });

  it('a killing hit also removes the summons, with no experience and no drops for them either', () => {
    // Boss at 5 HP in phase 2 with two summons beside it; attack 20 deals 17, halved to 8, which kills it.
    let state = withPlayer(openFight({ x: 6, y: 5 }, { phase: 2 }, { hp: 5 }), { stats: { attack: 20 } });
    state = addSummon(state, { x: 6, y: 4 });
    state = addSummon(state, { x: 7, y: 4 });
    const after = attack(state, bossOf(state).id);
    expect(after.enemies).toEqual([]);
    expect(after.boss).toBeNull();
    expect(after.bossEncounter).toBe('defeated');
    expect(after.player.stats.experience).toBe(0);
    expect(after.groundItems).toEqual([]);
    expect(after.nextItemId).toBe(state.nextItemId);
    expect(after.log.at(-1)!.message).toBe(BOSS_DEFEATED_MESSAGE);
  });

  it('in phase 2 with a summon alive, the hit is halved (rounded down, minimum 1)', () => {
    // Boss at 40 HP (phase 2) with one summon: attack 8 deals 5, halved to 2.
    let state = withPlayer(openFight({ x: 6, y: 5 }, { phase: 2 }, { hp: 40 }), { stats: { attack: 8 } });
    state = addSummon(state, { x: 6, y: 4 });
    const after = attack(state, bossOf(state).id);
    expect(bossOf(after).hp).toBe(38);
    expect(after.log.at(-1)!.message).toContain(HALVED_NOTE);
    // Odd damage is rounded down: attack 7 deals 4, halved to 2.
    const odd = withPlayer(openFight({ x: 6, y: 5 }, { phase: 2 }, { hp: 40 }), { stats: { attack: 7 } });
    const oddAfter = attack(addSummon(odd, { x: 6, y: 4 }), bossOf(odd).id);
    expect(bossOf(oddAfter).hp).toBe(38);
    // A 1-point hit stays 1, never 0.
    const weak = withPlayer(openFight({ x: 6, y: 5 }, { phase: 2 }, { hp: 40 }), { stats: { attack: 4 } });
    const weakAfter = attack(addSummon(weak, { x: 6, y: 4 }), bossOf(weak).id);
    expect(bossOf(weakAfter).hp).toBe(39);
  });

  it('no halving in phase 2 once the summons are gone, and none in phase 1', () => {
    const alone = withPlayer(openFight({ x: 6, y: 5 }, { phase: 2 }, { hp: 40 }), { stats: { attack: 8 } });
    expect(bossOf(attack(alone, bossOf(alone).id)).hp).toBe(35);
    const first = withPlayer(openFight({ x: 6, y: 5 }, {}, { hp: 60 }), { stats: { attack: 8 } });
    expect(bossOf(attack(first, bossOf(first).id)).hp).toBe(55);
  });

  it('a Pulse Wave that kills the summon first no longer halves the boss hit', () => {
    // The player stands between the summon (id 1, 1 HP) and the boss (id 2); the wave hits the summon first.
    // The summon is placed before the boss (no validation in between: a summon needs a spawned boss).
    const base = arena(corridor(6), { player: { x: 2, y: 1 }, enemies: [] });
    const summon: Enemy = { ...createEnemy('drone', base.nextEnemyId, { x: 1, y: 1 }), summoned: true, hp: 1, maxHp: 8 };
    const withSummon: GameState = { ...base, enemies: [summon], nextEnemyId: base.nextEnemyId + 1 };
    const state = withPlayer(withBoss(withSummon, { x: 3, y: 1 }, { dormant: false }, { hp: 40 }), {
      skills: [{ id: 'pulse-wave', level: 1 }],
      stats: { energy: 20, attack: 8 },
    });
    // Phase 2, but the only summon dies first, so the boss takes the full 5.
    const phased = { ...state, boss: { ...state.boss!, phase: 2 as const } };
    const after = applyAction(phased, { type: 'useSkill', skill: 'pulse-wave' });
    expect(after.enemies.some((enemy) => enemy.summoned)).toBe(false);
    expect(bossOf(after).hp).toBe(35);
    expect(after.log.at(-1)!.message).not.toContain(HALVED_NOTE);
    expect(after.player.stats.experience).toBe(0);
    expect(after.groundItems).toEqual([]);
  });

  it('a Pulse Wave that hits the boss first is halved while the summon still lives', () => {
    // The boss (id 1) comes before the summon (id 2); the wave hits the boss first, halved, then the summon.
    const base = arena(corridor(6), { player: { x: 2, y: 1 }, enemies: [] });
    const withBossFirst = withBoss(base, { x: 3, y: 1 }, { dormant: false, phase: 2 }, { hp: 40 });
    const state = withPlayer(addSummon(withBossFirst, { x: 1, y: 1 }, 1), {
      skills: [{ id: 'pulse-wave', level: 1 }],
      stats: { energy: 20, attack: 8 },
    });
    const after = applyAction(state, { type: 'useSkill', skill: 'pulse-wave' });
    expect(bossOf(after).hp).toBe(38);
    expect(after.enemies.some((enemy) => enemy.summoned)).toBe(false);
    expect(after.log.at(-1)!.message).toContain(HALVED_NOTE);
    expect(after.player.stats.experience).toBe(0);
  });

  it('a Power Strike on the boss follows the same order, including the phase change', () => {
    // Boss at 60 HP (phase 1); a level 1 Power Strike with attack 10 deals 10 * 2 - 3 = 17, leaving 43 HP in phase 2.
    const state = withPlayer(openFight({ x: 6, y: 5 }, {}, { hp: 60 }), {
      skills: [{ id: 'power-strike', level: 1 }],
      stats: { attack: 10, energy: 20 },
    });
    const after = applyAction(state, { type: 'useSkill', skill: 'power-strike', targetId: bossOf(state).id });
    expect(bossOf(after).hp).toBe(43);
    expect(after.boss!.phase).toBe(2);
    expect(after.boss!.summonTimer).toBe(0);
    expect(after.log.at(-1)!.message).toBe(PHASE_2_LINE);
    expect(after.log.at(-2)!.message).toContain('Power Strike');
  });
});

describe('phase 1: the cross lock (4.4)', () => {
  it('the lock is the player tile plus its four neighbours, floor tiles only', () => {
    // The player stands against the top wall: the tile above is a wall, so the cross has four tiles.
    const state = openFight({ x: 2, y: 1 }, { dormant: false });
    const after = runEnemyPhase(state);
    expect(after.boss!.telegraph).toEqual([
      { x: 2, y: 1 },
      { x: 2, y: 2 },
      { x: 1, y: 1 },
      { x: 3, y: 1 },
    ]);
    expect(after.log.at(-1)!.message).toBe(BOSS_LOCK_MESSAGE);
  });

  it('standing still on the locked tile is hit for 8 minus defence; leaving the cross is not', () => {
    const locked = openCross({ x: 6, y: 5 });
    const state = sturdy(openFight({ x: 6, y: 5 }, { telegraph: locked }));
    const after = runEnemyPhase(state);
    expect(after.player.stats.hp).toBe(900 - (BOSS_SHOT_DAMAGE - 1));
    expect(after.boss!.telegraph).toEqual(openCross({ x: 6, y: 5 }));
    expect(countLines(after, BOSS_LOCK_MESSAGE)).toBe(1);
    // Two steps away: the cross no longer covers the player.
    const moved = sturdy(openFight({ x: 6, y: 3 }, { telegraph: locked }));
    const safe = runEnemyPhase(moved);
    expect(safe.player.stats.hp).toBe(900);
  });

  it('a wall blocking the line of sight means no lock and no fire, even on a locked tile', () => {
    const map = walledMap();
    const bossPos = { x: 8, y: 3 };
    const locked = crossOf({ x: 2, y: 3 });
    const state = sturdy(withBoss(onMap(map, { x: 2, y: 3 }), bossPos, { dormant: false, telegraph: locked }));
    const after = runEnemyPhase(state);
    expect(after.boss!.telegraph).toBeNull();
    expect(after.player.stats.hp).toBe(900);
    expect(countLines(after, BOSS_LOCK_MESSAGE)).toBe(0);
  });

  it('one move cannot escape the cross, but two moves can (end of turn)', () => {
    // Player at (6, 5), boss at (7, 5): the lock covers (6, 5) and its neighbours.
    const locked = openCross({ x: 6, y: 5 });
    const state = sturdy(openFight({ x: 6, y: 5 }, { telegraph: locked }));
    // One move to (6, 4) is still on the cross; the enemy phase fires.
    const oneMove = endTurn(applyAction(state, { type: 'move', direction: 'up' }));
    expect(oneMove.player.stats.hp).toBe(900 - (BOSS_SHOT_DAMAGE - 1));
    // Two moves to (6, 3) leave the cross; the enemy phase does not fire.
    const twoMoves = endTurn(
      applyAction(applyAction(state, { type: 'move', direction: 'up' }), { type: 'move', direction: 'up' }),
    );
    expect(twoMoves.player.stats.hp).toBe(900);
  });
});

describe('phase 2: summons (4.4)', () => {
  // Step 6 adjustment package 3 (approved 2026-12-12): summon cycle 3 -> 4 actions.
  it('summons every 4 actions: on action 1, then action 5, with the timer cycling 0 -> 3 -> 2 -> 1 -> 0', () => {
    let state = sturdy(openFight({ x: 2, y: 5 }, { phase: 2, summonTimer: 0 }));
    state = runEnemyPhase(state);
    expect(summonCount(state)).toBe(1);
    expect(state.boss!.summonTimer).toBe(3);
    expect(countLines(state, BOSS_SUMMON_MESSAGE)).toBe(1);
    // The summon spawns on the free adjacent tile with the smallest y, then smallest x: (7, 4).
    expect(state.enemies.find((enemy) => enemy.summoned)!.position).toEqual({ x: 7, y: 4 });
    state = runEnemyPhase(state);
    expect(summonCount(state)).toBe(1);
    expect(state.boss!.summonTimer).toBe(2);
    state = runEnemyPhase(state);
    expect(summonCount(state)).toBe(1);
    expect(state.boss!.summonTimer).toBe(1);
    state = runEnemyPhase(state);
    expect(summonCount(state)).toBe(1);
    expect(state.boss!.summonTimer).toBe(0);
    state = runEnemyPhase(state);
    expect(summonCount(state)).toBe(2);
    expect(state.boss!.summonTimer).toBe(3);
    expect(countLines(state, BOSS_SUMMON_MESSAGE)).toBe(2);
  });

  it('at most 2 summons live at once; the timer still cycles and skips the summon', () => {
    let state = sturdy(openFight({ x: 2, y: 5 }, { phase: 2, summonTimer: 0 }));
    state = addSummon(state, { x: 6, y: 4 });
    state = addSummon(state, { x: 6, y: 5 });
    expect(summonCount(state)).toBe(2);
    const after = runEnemyPhase(state);
    expect(summonCount(after)).toBe(2);
    // Step 6 adjustment package 3 (approved 2026-12-12): timer resets to 3 (4-action cycle).
    expect(after.boss!.summonTimer).toBe(3);
    expect(countLines(after, BOSS_SUMMON_MESSAGE)).toBe(0);
    // The timer keeps cycling even with the cap reached.
    const second = runEnemyPhase(after);
    expect(second.boss!.summonTimer).toBe(2);
    const third = runEnemyPhase(second);
    expect(third.boss!.summonTimer).toBe(1);
    expect(summonCount(third)).toBe(2);
  });

  it('with no free tile next to the boss, the summon is skipped and the timer resets', () => {
    // The boss is walled in on all four sides: no free adjacent tile exists.
    const map = roomMap(['#####', '#.#.#', '#####']);
    const state = withBoss(onMap(map, { x: 1, y: 1 }), { x: 3, y: 1 }, { dormant: false, phase: 2, summonTimer: 0 });
    const after = runEnemyPhase(state);
    expect(summonCount(after)).toBe(0);
    // Step 6 adjustment package 3 (approved 2026-12-12): timer resets to 3 (4-action cycle).
    expect(after.boss!.summonTimer).toBe(3);
    expect(countLines(after, BOSS_SUMMON_MESSAGE)).toBe(0);
  });

  it('in phase 2 the lock only happens once every 2 actions', () => {
    // Action 1: the timer ticks 1 -> 0 with no summon, and the boss locks.
    let state = sturdy(openFight({ x: 2, y: 5 }, { phase: 2, summonTimer: 1, telegraph: null }));
    state = runEnemyPhase(state);
    expect(state.boss!.telegraph).toEqual(openCross({ x: 2, y: 5 }));
    expect(summonCount(state)).toBe(0);
    expect(state.boss!.summonTimer).toBe(0);
    // Action 2: the boss fires and clears the lock without re-locking.
    state = runEnemyPhase(state);
    expect(state.boss!.telegraph).toBeNull();
    expect(state.player.stats.hp).toBe(900 - (BOSS_SHOT_DAMAGE - 1));
    expect(summonCount(state)).toBe(1);
    // Action 3: the boss locks again.
    state = runEnemyPhase(state);
    expect(state.boss!.telegraph).toEqual(openCross({ x: 2, y: 5 }));
  });

  it('killing a summon changes nothing in experience, level, drops or the item counter', () => {
    // The player stands next to the summon and attacks it.
    const base = arena(corridor(6), { player: { x: 2, y: 1 }, enemies: [] });
    const withBossFirst = withBoss(base, { x: 3, y: 1 }, { dormant: false, phase: 2 }, { hp: 40 });
    const state = withPlayer(addSummon(withBossFirst, { x: 1, y: 1 }, 1), { stats: { attack: 10 } });
    const summonId = state.enemies.find((enemy) => enemy.summoned)!.id;
    const after = attack(state, summonId);
    expect(after.enemies.some((enemy) => enemy.summoned)).toBe(false);
    expect(after.player.stats.experience).toBe(0);
    expect(after.player.stats.level).toBe(1);
    expect(after.groundItems).toEqual([]);
    expect(after.nextItemId).toBe(state.nextItemId);
    expect(after.player.skillOffer).toBeNull();
    expect(bossOf(after).hp).toBe(40);
  });

  it('30 enemy phases of summon-and-kill leave the player unchanged and never exceed 2 summons', () => {
    // A sturdy player with an Assault Rifle (2 free attacks a turn, 10 damage a hit) next to the boss
    // kills every summon; the boss keeps summoning, at most one per 3 actions.
    let state = sturdy(openFight({ x: 6, y: 5 }, { phase: 2, summonTimer: 0 }));
    state = withPlayer(state, { equipment: { weapon: 'assault-rifle' }, stats: { attack: 10 } });
    const start = viaJson(state) as GameState;
    for (let i = 0; i < 30; i++) {
      state = endTurn(state);
      expect(summonCount(state), `phase ${i + 1}`).toBeLessThanOrEqual(2);
      for (const summon of state.enemies.filter((enemy) => enemy.summoned)) {
        state = attack(state, summon.id);
      }
      expect(summonCount(state), `after kills ${i + 1}`).toBe(0);
    }
    expect(state.player.stats.experience).toBe(start.player.stats.experience);
    expect(state.player.stats.level).toBe(start.player.stats.level);
    expect(state.groundItems).toEqual(start.groundItems);
    expect(state.nextItemId).toBe(start.nextItemId);
    expect(state.player.inventory).toEqual(start.player.inventory);
  });
});

describe('phase 3: core overload (4.4)', () => {
  it('entering phase 3 clears the lock, sets the countdown to 4 and drops defence to 0', () => {
    // Boss at 30 HP (phase 2) with a lock set; attack 10 deals 7, leaving 23 HP, which is phase 3.
    const state = withPlayer(openFight({ x: 6, y: 5 }, { phase: 2, telegraph: openCross({ x: 6, y: 5 }) }, { hp: 30 }), {
      stats: { attack: 10 },
    });
    const after = attack(state, bossOf(state).id);
    expect(bossOf(after).hp).toBe(23);
    expect(after.boss!.phase).toBe(3);
    expect(after.boss!.telegraph).toBeNull();
    expect(after.boss!.overloadTimer).toBe(BOSS_OVERLOAD_CYCLE);
    expect(bossOf(after).defense).toBe(0);
    expect(after.log.at(-1)!.message).toBe(PHASE_3_LINE);
  });

  it('an adjacent player takes the melee hit every action, and the countdown ticks down', () => {
    // Player next to the boss, countdown 4: no detonation yet, melee 10 minus defence 1.
    let state = sturdy(openFight({ x: 6, y: 5 }, { phase: 3, overloadTimer: 4 }));
    state = runEnemyPhase(state);
    expect(state.player.stats.hp).toBe(900 - (BOSS_MELEE_DAMAGE - 1));
    expect(state.boss!.overloadTimer).toBe(3);
    state = runEnemyPhase(state);
    expect(state.player.stats.hp).toBe(900 - 2 * (BOSS_MELEE_DAMAGE - 1));
    expect(state.boss!.overloadTimer).toBe(2);
  });

  it('at countdown 0 the core detonates and the timer resets to 4', () => {
    // Player 2 away from the boss (inner ring) with the countdown at 1: melee does not reach,
    // but the detonation hits for 15 minus defence, and the timer resets.
    let state = sturdy(openFight({ x: 5, y: 5 }, { phase: 3, overloadTimer: 1 }));
    state = runEnemyPhase(state);
    expect(state.player.stats.hp).toBe(900 - (BOSS_BLAST_INNER_DAMAGE - 1));
    expect(state.boss!.overloadTimer).toBe(BOSS_OVERLOAD_CYCLE);
    expect(countLines(state, BOSS_DETONATE_MESSAGE)).toBe(1);
  });

  it('the inner ring is hit without line of sight; the outer ring only with it', () => {
    // Inner ring, no line of sight: the player is 2 away behind the wall, still hit.
    const map = walledMap();
    const inner = sturdy(withBoss(onMap(map, { x: 6, y: 3 }), { x: 8, y: 3 }, { dormant: false, phase: 3, overloadTimer: 1 }));
    const innerAfter = runEnemyPhase(inner);
    expect(innerAfter.player.stats.hp).toBe(900 - (BOSS_BLAST_INNER_DAMAGE - 1));
    // Outer ring, no line of sight: the player is 4 away behind the wall, not hit.
    const outer = sturdy(withBoss(onMap(map, { x: 4, y: 3 }), { x: 8, y: 3 }, { dormant: false, phase: 3, overloadTimer: 1 }));
    const outerAfter = runEnemyPhase(outer);
    expect(outerAfter.player.stats.hp).toBe(900);
    // Outer ring with line of sight: the player is 4 away on the open map, hit for 6 minus defence.
    const open = sturdy(openFight({ x: 3, y: 5 }, { phase: 3, overloadTimer: 1 }));
    const openAfter = runEnemyPhase(open);
    expect(openAfter.player.stats.hp).toBe(900 - (BOSS_BLAST_OUTER_DAMAGE - 1));
  });

  it('at distance 7 or more the blast does not reach', () => {
    // A long corridor: the player is 7 away from the boss, countdown at 1.
    const long = roomMap(['##############', '#............#', '##############']);
    const state = sturdy(withBoss(onMap(long, { x: 2, y: 1 }), { x: 9, y: 1 }, { dormant: false, phase: 3, overloadTimer: 1 }));
    const after = runEnemyPhase(state);
    expect(after.player.stats.hp).toBe(900);
    expect(after.boss!.overloadTimer).toBe(BOSS_OVERLOAD_CYCLE);
  });

  it('an adjacent player takes both the melee hit and the inner blast on a detonation turn', () => {
    const state = sturdy(openFight({ x: 6, y: 5 }, { phase: 3, overloadTimer: 1 }));
    const after = runEnemyPhase(state);
    expect(after.player.stats.hp).toBe(900 - (BOSS_MELEE_DAMAGE - 1) - (BOSS_BLAST_INNER_DAMAGE - 1));
    expect(after.boss!.overloadTimer).toBe(BOSS_OVERLOAD_CYCLE);
  });
});

describe('deferred generation (4.1)', () => {
  /** A state with a pending boss: the player stands in the boss room of a 9x7 open map. */
  function pendingInBossRoom(playerPos: Position): GameState {
    const map = openMap();
    return { ...onMap(map, playerPos), bossEncounter: 'pending', boss: null };
  }

  it('a v3 save migrates to pending, then spawns in the boss room at the end of the turn, already awake', () => {
    // The migration itself is covered by MigrationV3.test.ts; here the pending state spawns on end of turn.
    const state = pendingInBossRoom({ x: 6, y: 4 });
    const after = endTurn(state);
    expect(after.bossEncounter).toBe('spawned');
    expect(after.boss).toEqual({
      enemyId: bossOf(after).id,
      phase: 1,
      telegraph: null,
      summonTimer: 0,
      overloadTimer: 0,
      dormant: false,
    });
    expect(bossOf(after).position).toEqual(roomCenter(getRoom(after.map, after.map.bossRoomId)));
    expect(after.turn).toBe(state.turn + 1);
    expect(after.log.at(-1)!.message).toBe(BOSS_APPEARS_MESSAGE);
    expect(validateGameState(viaJson(after))).toBeNull();
    // It acts in the very next enemy phase: the player is in the boss room, so it locks.
    const next = runEnemyPhase(after);
    expect(next.boss!.telegraph).toEqual(crossOf({ x: 6, y: 4 }));
  });

  it('a busy centre uses the nearest free tile (ties: smaller y, then smaller x)', () => {
    // The player stands on the centre: the boss appears on (7, 4), the nearest free tile.
    const state = pendingInBossRoom({ x: 7, y: 5 });
    const after = endTurn(state);
    expect(bossOf(after).position).toEqual({ x: 7, y: 4 });
    expect(after.bossEncounter).toBe('spawned');
  });

  it('no free tile in the room defers to the next turn and logs the reason exactly once', () => {
    // A 1x1 boss room with the player on its only tile: no tile is free.
    const map = roomMap(['#####', '#...#', '#####']);
    const state: GameState = { ...onMap(map, { x: 3, y: 1 }), bossEncounter: 'pending', boss: null };
    const first = endTurn(state);
    expect(first.bossEncounter).toBe('pending');
    expect(first.boss).toBeNull();
    expect(first.enemies).toEqual([]);
    expect(countLines(first, NO_BOSS_TILE_MESSAGE)).toBe(1);
    const second = endTurn(first);
    expect(second.bossEncounter).toBe('pending');
    expect(countLines(second, NO_BOSS_TILE_MESSAGE)).toBe(1);
  });

  it('no duplicate spawns across repeated end-turns, and no spawn outside the boss room', () => {
    const state = pendingInBossRoom({ x: 6, y: 4 });
    const first = endTurn(state);
    expect(first.enemies.filter((enemy) => enemy.kind === 'overseer').length).toBe(1);
    const second = endTurn(first);
    expect(second.enemies.filter((enemy) => enemy.kind === 'overseer').length).toBe(1);
    expect(second.bossEncounter).toBe('spawned');
    // The player is in the start room, not the boss room: nothing spawns.
    const outside = pendingInBossRoom({ x: 1, y: 1 });
    const after = endTurn(outside);
    expect(after.bossEncounter).toBe('pending');
    expect(after.enemies).toEqual([]);
  });

  it('a player who dies of suffocation in the boss room gets no boss', () => {
    // Oxygen 1, so the end of turn kills the player before any deferred spawn could happen.
    const state = withPlayer(pendingInBossRoom({ x: 6, y: 4 }), { stats: { oxygen: 1, hp: SUFFOCATION_DAMAGE } });
    const after = endTurn(state);
    expect(after.status).toBe('lost');
    expect(after.bossEncounter).toBe('pending');
    expect(after.enemies).toEqual([]);
  });

  it('placeBoss with an enemy on the centre uses the nearest free tile', () => {
    const map = openMap();
    const room = getRoom(map, map.bossRoomId);
    const center = roomCenter(room);
    const drone = createEnemy('drone', 1, center);
    const placed = placeBoss(map, { x: 1, y: 1 }, [drone], 2);
    expect(placed.enemyId).toBe(2);
    expect(placed.enemies).toEqual([drone, createEnemy('overseer', 2, { x: center.x, y: center.y - 1 })]);
    expect(placed.nextEnemyId).toBe(3);
  });
});

describe('victory (5, 6)', () => {
  /**
   * A corridor with the exit at (2, 2), the boss room at (3, 2), and the start room at (4, 2):
   * the player can stand next to the boss and next to the exit in the same turn.
   */
  function victoryMap(): GameMap {
    return {
      ...mapWithRooms(
        ['#######', '#.....#', '#.E...#', '#.....#', '#######'],
        [
          { x: 4, y: 2, w: 1, h: 1, type: 'start' },
          { x: 3, y: 2, w: 1, h: 1, type: 'boss' },
        ],
      ),
      startRoomId: 0,
      bossRoomId: 1,
      exitRoomId: 0,
    };
  }

  /** The boss at 1 HP, the player beside it, on the last floor: one hit kills it, two steps win. */
  function lastFloorFight(playerPos: Position = { x: 4, y: 2 }): GameState {
    const map = victoryMap();
    const state = withPlayer(withBoss(onMap(map, playerPos), { x: 3, y: 2 }, { dormant: false }, { hp: 1 }), {
      stats: { attack: 10 },
    });
    return { ...state, floor: 1, maxFloors: 1, bossEncounter: 'spawned' };
  }

  it('the exit is locked while the boss lives and unlocks after the kill', () => {
    // The player stands on the exit while the boss lives: ending the turn leaves them playing.
    const onExit = lastFloorFight({ x: 2, y: 2 });
    expect(endTurn(onExit).status).toBe('playing');
    expect(endTurn(onExit).floorBossDefeated).toBe(false);
    // After the kill, the same end of turn wins.
    const killed = attack(onExit, bossOf(onExit).id);
    expect(killed.floorBossDefeated).toBe(true);
    expect(endTurn(killed).status).toBe('won');
  });

  it('walking onto the exit right after the kill wins, with no enemy phase in between', () => {
    const state = lastFloorFight();
    const killed = attack(state, bossOf(state).id);
    expect(killed.turn).toBe(state.turn);
    const won = applyAction(applyAction(killed, { type: 'move', direction: 'left' }), { type: 'move', direction: 'left' });
    expect(won.status).toBe('won');
    expect(won.turn).toBe(state.turn);
    expect(won.enemies).toEqual([]);
    expect(won.player.position).toEqual({ x: 2, y: 2 });
  });

  it('standing on the exit at the end of the turn after the kill also wins', () => {
    const state = lastFloorFight({ x: 2, y: 2 });
    const killed = attack(state, bossOf(state).id);
    expect(killed.status).toBe('playing');
    const after = endTurn(killed);
    expect(after.status).toBe('won');
    expect(after.turn).toBe(state.turn + 1);
  });

  it('an enemy killing the player on the exit at the end of the turn wins the loss, not the win', () => {
    // The boss is already dead; a hunter stands next to the player on the exit and kills them in the enemy phase.
    const map = victoryMap();
    const base: GameState = {
      ...onMap(map, { x: 2, y: 2 }),
      floor: 1,
      maxFloors: 1,
      floorBossDefeated: true,
      bossEncounter: 'defeated',
      boss: null,
    };
    const hunter = createEnemy('hunter', base.nextEnemyId, { x: 3, y: 2 });
    const state = withPlayer(expectSavable({ ...base, enemies: [hunter], nextEnemyId: base.nextEnemyId + 1 }), {
      stats: { hp: 1 },
    });
    const after = endTurn(state);
    expect(after.status).toBe('lost');
    expect(after.lostReason).toBe('enemy');
  });

  it('no detonation after the boss is defeated in the player phase', () => {
    // The boss is in phase 3 with the countdown at 1; the player kills it, then ends the turn.
    const state = withPlayer(openFight({ x: 6, y: 5 }, { phase: 3, overloadTimer: 1 }, { hp: 1 }), { stats: { attack: 10 } });
    const killed = attack(state, bossOf(state).id);
    expect(killed.boss).toBeNull();
    const after = endTurn(killed);
    expect(after.status).toBe('playing');
    expect(countLines(after, BOSS_DETONATE_MESSAGE)).toBe(0);
  });

  it('actions after winning return the same state', () => {
    const state = lastFloorFight();
    const won = applyAction(
      applyAction(attack(state, bossOf(state).id), { type: 'move', direction: 'left' }),
      { type: 'move', direction: 'left' },
    );
    expect(won.status).toBe('won');
    expect(applyAction(won, { type: 'move', direction: 'right' })).toEqual(won);
    expect(applyAction(won, { type: 'endTurn' })).toEqual(won);
    expect(applyAction(won, { type: 'attack', targetId: 1 })).toEqual(won);
  });

  it('a win can be saved and loaded', () => {
    const state = lastFloorFight();
    const won = applyAction(
      applyAction(attack(state, bossOf(state).id), { type: 'move', direction: 'left' }),
      { type: 'move', direction: 'left' },
    );
    const loaded = validateGameState(viaJson(won));
    expect(loaded).toBeNull();
    expect((viaJson(won) as GameState).status).toBe('won');
  });
});

describe('randomness and save/load consistency (10)', () => {
  it('enemy phases with the boss do not change the random state', () => {
    const cases: GameState[] = [
      openFight({ x: 2, y: 5 }, { dormant: true }),
      openFight({ x: 6, y: 5 }, { telegraph: openCross({ x: 6, y: 5 }) }),
      sturdy(openFight({ x: 2, y: 5 }, { phase: 2, summonTimer: 0 })),
      sturdy(openFight({ x: 6, y: 5 }, { phase: 3, overloadTimer: 1 })),
    ];
    for (const state of cases) {
      expect(runEnemyPhase(state).rngState).toBe(state.rngState);
    }
  });

  it('with crit chance 0, hitting the boss draws no random number', () => {
    const state = withPlayer(openFight({ x: 6, y: 5 }, {}, { hp: 60 }), { stats: { attack: 10 } });
    const after = attack(state, bossOf(state).id);
    expect(after.rngState).toBe(state.rngState);
    const skilled = withPlayer(openFight({ x: 6, y: 5 }, {}, { hp: 60 }), {
      skills: [{ id: 'power-strike', level: 1 }],
      stats: { attack: 10, energy: 20 },
    });
    const skillAfter = applyAction(skilled, { type: 'useSkill', skill: 'power-strike', targetId: bossOf(skilled).id });
    expect(skillAfter.rngState).toBe(skilled.rngState);
  });

  it('a save/load round trip is bit-identical for every following step', () => {
    const cases: Array<[string, GameState]> = [
      ['phase 1, locked', openFight({ x: 6, y: 5 }, { telegraph: openCross({ x: 6, y: 5 }) })],
      ['phase 2, with a summon', addSummon(sturdy(openFight({ x: 2, y: 5 }, { phase: 2, summonTimer: 1 })), { x: 7, y: 4 })],
      ['phase 3, mid-countdown', sturdy(openFight({ x: 6, y: 5 }, { phase: 3, overloadTimer: 2 }))],
      ['pending, in the boss room', { ...onMap(openMap(), { x: 6, y: 4 }), bossEncounter: 'pending', boss: null }],
      ['pending, outside the boss room', { ...onMap(openMap(), { x: 1, y: 1 }), bossEncounter: 'pending', boss: null }],
    ];
    for (const [name, state] of cases) {
      expect(validateGameState(viaJson(state)), name).toBeNull();
      const direct = endTurn(state);
      const loaded = endTurn(viaJson(state) as GameState);
      expect(loaded, name).toStrictEqual(direct);
      // The pending cases have no overseer to attack.
      if (state.enemies.some((enemy) => enemy.kind === 'overseer')) {
        const directAttack = attack(state, bossOf(state).id);
        const loadedAttack = attack(viaJson(state) as GameState, bossOf(state).id);
        expect(loadedAttack, name).toStrictEqual(directAttack);
      }
    }
  });

  it('the save schema rejects two overseers and an overseer while pending', () => {
    const base = openFight({ x: 6, y: 5 });
    const two = viaJson({
      ...base,
      enemies: [...base.enemies, createEnemy('overseer', base.nextEnemyId, { x: 2, y: 2 })],
      nextEnemyId: base.nextEnemyId + 1,
    });
    expect(validateGameState(two)).toMatch(/overseer/i);
    const pending = viaJson({ ...base, bossEncounter: 'pending' });
    expect(validateGameState(pending)).toMatch(/overseer/i);
  });
});
