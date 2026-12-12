import { describe, expect, it } from 'vitest';
import { GUARDED_DAMAGE, GUARDED_NOTE, runEnemyPhase } from '../src/combat/CombatEngine';
import { calculateDamage } from '../src/combat/DamageCalculator';
import { applyAction, createNewGame, startRun } from '../src/core/GameEngine';
import type { GameState } from '../src/core/GameState';
import type { Position } from '../src/core/geometry';
import { RandomGenerator } from '../src/core/RandomGenerator';
import { SPECIAL_ENEMY_DEFS, isSpecialKind } from '../src/data/enemies';
import { ARMOR_IDS, CHIP_IDS } from '../src/data/weapons';
import { GUARD_CYCLE, createEnemy, type Enemy } from '../src/entities/Enemy';
import { grantExperience } from '../src/systems/ExperienceSystem';
import { validateGameState } from '../src/systems/SaveSchema';
import { spawnEnemies } from '../src/world/EnemySpawner';
import { getRoom, getTile, roomCenter, roomContains, type GameMap } from '../src/world/GameMap';
import { NO_GUARDIAN_MESSAGE, addFloorGuardian, bossDoorway, guardianTile, placeGuardian } from '../src/world/GuardianSpawner';
import { GUARDIAN_DROPS, rollGuardianDrop } from '../src/world/LootSpawner';
import { arena, corridor } from './helpers/arena';
import { mapWithRooms } from './helpers/asciiMap';
import { findTile } from './helpers/enemyStates';
import { expectSavable, viaJson, withPlayer } from './helpers/loadout';

/** Phase 4 step 3: the Elite Guardian (docs/PHASE4_PLAN.md 3.2 and 3.3). */

const SEEDS = Array.from({ length: 200 }, (_, i) => String(i + 1));
const NAME = SPECIAL_ENEMY_DEFS.guardian.name;
const STANCE_LINE = `${NAME} 進入防禦姿態。`;

const guardianOf = (state: GameState): Enemy => {
  const guardian = state.enemies.find((enemy) => enemy.kind === 'guardian');
  if (guardian === undefined) throw new Error('no guardian');
  return guardian;
};
const ordinary = (state: GameState): Enemy[] => state.enemies.filter((enemy) => !isSpecialKind(enemy.kind));
const isCorridor = (map: GameMap, pos: Position): boolean =>
  getTile(map, pos) === 'floor' && !map.rooms.some((room) => roomContains(room, pos));

/** `state` plus a Guardian on `position` (next free id), checked to be savable. */
function withGuardian(state: GameState, position: Position, patch: Partial<Enemy> = {}): GameState {
  const guardian: Enemy = { ...createEnemy('guardian', state.nextEnemyId, position), ...patch };
  return expectSavable({ ...state, enemies: [...state.enemies, guardian], nextEnemyId: state.nextEnemyId + 1 });
}

/** A corridor with the player at x = 1 and an awake Guardian right beside it at x = 2. */
function besideGuardian(patch: Partial<Enemy> = {}, length = 8): GameState {
  const base = arena(corridor(length), { player: { x: 1, y: 1 }, enemies: [] });
  return withGuardian(base, { x: 2, y: 1 }, { aiState: 'chase', lastSeen: { x: 1, y: 1 }, ...patch });
}

const stanceLines = (state: GameState): number => state.log.filter((entry) => entry.message === STANCE_LINE).length;

describe('placement (3.2, 3.3)', () => {
  it('every real floor 1 has at most one Guardian, on a corridor tile, after the ordinary enemies (seeds 1..200)', () => {
    let without = 0;
    for (const seed of SEEDS) {
      const run = startRun(seed);
      const base = createNewGame(seed);
      const spawned = spawnEnemies(seed, 1, base.map, base.player.position);
      expect(ordinary(run), `seed ${seed}`).toEqual(spawned.enemies);
      const guardians = run.enemies.filter((enemy) => enemy.kind === 'guardian');
      expect(guardians.length, `seed ${seed}`).toBeLessThanOrEqual(1);
      const expected = guardianTile(run.map, [run.player.position, ...spawned.enemies.map((enemy) => enemy.position)]);
      if (guardians.length === 0) {
        without += 1;
        expect(expected, `seed ${seed}`).toBeNull();
        continue;
      }
      const guardian = guardians[0]!;
      expect(guardian.position, `seed ${seed}`).toEqual(expected);
      expect(isCorridor(run.map, guardian.position), `seed ${seed}`).toBe(true);
      expect(guardian.id, `seed ${seed}`).toBe(spawned.nextEnemyId);
      // Phase 4 step 4: startRun also places the Boss after the Guardian, so the id counter advances by 2, not 1.
      expect(run.nextEnemyId, `seed ${seed}`).toBe(spawned.nextEnemyId + 2);
      expect(guardian).toEqual(createEnemy('guardian', guardian.id, guardian.position));
      expect(run.rngState, `seed ${seed}`).toBe(base.rngState);
      expect(validateGameState(viaJson(run)), `seed ${seed}`).toBeNull();
    }
    // Measured: every one of the 200 floors has a free corridor tile for its Guardian.
    expect(without).toBe(0);
  });

  it('the doorway is the corridor tile just outside the boss room on the way from the start room (seeds 1..200)', () => {
    for (const seed of SEEDS) {
      const { map } = createNewGame(seed);
      const doorway = bossDoorway(map)!;
      const boss = getRoom(map, map.bossRoomId);
      expect(roomContains(boss, doorway), `seed ${seed}`).toBe(false);
      const besideBoss = [
        { x: doorway.x + 1, y: doorway.y },
        { x: doorway.x - 1, y: doorway.y },
        { x: doorway.x, y: doorway.y + 1 },
        { x: doorway.x, y: doorway.y - 1 },
      ].some((pos) => roomContains(boss, pos));
      expect(besideBoss, `seed ${seed}`).toBe(true);
    }
  });

  // Start room on the left, boss room on the right, one corridor between them with a short branch up and down:
  // the doorway is (6, 3); (5, 3) is 1 step from it; (4, 3), (5, 2) and (5, 4) are 2 steps from it.
  const ROWS = ['###########', '#...###...#', '#...#.#...#', '#.........#', '#...#.#...#', '#...###...#', '###########'];
  const hall = (): GameMap => ({
    ...mapWithRooms(ROWS, [
      { x: 1, y: 1, w: 3, h: 5, type: 'start' },
      { x: 7, y: 1, w: 3, h: 5, type: 'boss' },
    ]),
    startRoomId: 0,
    bossRoomId: 1,
    exitRoomId: 1,
  });
  const PLAYER = { x: 2, y: 3 };

  it('stands on the doorway when it is free', () => {
    expect(bossDoorway(hall())).toEqual({ x: 6, y: 3 });
    expect(guardianTile(hall(), [PLAYER])).toEqual({ x: 6, y: 3 });
  });

  it('the doorway depends on the map alone: a unit standing in the way does not move it', () => {
    expect(bossDoorway(hall())).toEqual({ x: 6, y: 3 });
    expect(guardianTile(hall(), [PLAYER, { x: 5, y: 3 }])).toEqual({ x: 6, y: 3 });
  });

  it('a taken doorway: the nearest free corridor tile by walking distance', () => {
    expect(guardianTile(hall(), [PLAYER, { x: 6, y: 3 }])).toEqual({ x: 5, y: 3 });
  });

  it('a tie in distance goes to the smaller y, then the smaller x', () => {
    const taken = [PLAYER, { x: 6, y: 3 }, { x: 5, y: 3 }];
    expect(guardianTile(hall(), taken)).toEqual({ x: 5, y: 2 });
    expect(guardianTile(hall(), [...taken, { x: 5, y: 2 }])).toEqual({ x: 4, y: 3 });
    expect(guardianTile(hall(), [...taken, { x: 5, y: 2 }, { x: 4, y: 3 }])).toEqual({ x: 5, y: 4 });
  });

  it('no free corridor tile: no Guardian, and the enemies and ids are left as they were', () => {
    const corridorTiles = [{ x: 4, y: 3 }, { x: 5, y: 3 }, { x: 6, y: 3 }, { x: 5, y: 2 }, { x: 5, y: 4 }];
    const enemies = corridorTiles.map((pos, i) => createEnemy('drone', i + 1, pos));
    expect(guardianTile(hall(), [PLAYER, ...corridorTiles])).toBeNull();
    expect(placeGuardian(hall(), PLAYER, enemies, 6)).toEqual({ enemies, nextEnemyId: 6, placed: false });
  });

  /** A floor on the hand-drawn map with the player in the start room and drones on the given tiles. */
  const hallFloor = (drones: Position[]): GameState => {
    const base = createNewGame('guardian-hall');
    const enemies = drones.map((pos, i) => createEnemy('drone', i + 1, pos));
    return { ...base, map: hall(), player: { ...base.player, position: PLAYER }, enemies, nextEnemyId: enemies.length + 1 };
  };

  it('addFloorGuardian with no free corridor tile: exactly one log line, nothing else changes', () => {
    const full = hallFloor([{ x: 4, y: 3 }, { x: 5, y: 3 }, { x: 6, y: 3 }, { x: 5, y: 2 }, { x: 5, y: 4 }]);
    const after = addFloorGuardian(full);
    expect(after.log).toEqual([...full.log, { turn: full.turn, message: NO_GUARDIAN_MESSAGE }]);
    expect({ ...after, log: full.log }).toEqual(full);
  });

  it('addFloorGuardian with a free tile: the Guardian is added and no line is logged', () => {
    const open = hallFloor([{ x: 8, y: 3 }]);
    const after = addFloorGuardian(open);
    expect(after.log).toEqual(open.log);
    expect(after.enemies).toEqual([...open.enemies, createEnemy('guardian', 2, { x: 6, y: 3 })]);
    expect(after.nextEnemyId).toBe(3);
  });

  it('placeGuardian adds it after the ordinary enemies with the next id', () => {
    const enemies = [createEnemy('robot', 1, { x: 8, y: 3 })];
    expect(placeGuardian(hall(), PLAYER, enemies, 2)).toEqual({
      enemies: [...enemies, createEnemy('guardian', 2, { x: 6, y: 3 })],
      nextEnemyId: 3,
      placed: true,
    });
  });

  it('createNewGame has no Guardian', () => {
    for (const seed of SEEDS.slice(0, 20)) expect(createNewGame(seed).enemies).toEqual([]);
  });

  it('the next floor gets its own Guardian, placed by the same rule', () => {
    const base = createNewGame('guardian-descend', 2);
    const onExit = { ...base, floorBossDefeated: true, bossEncounter: 'defeated' as const, player: { ...base.player, position: findTile(base.map, 'exit') } };
    const next = applyAction(onExit, { type: 'endTurn' });
    expect(next.floor).toBe(2);
    const spawned = spawnEnemies('guardian-descend', 2, next.map, next.player.position);
    expect(next.enemies).toEqual(placeGuardian(next.map, next.player.position, spawned.enemies, spawned.nextEnemyId).enemies);
    expect(next.enemies.filter((enemy) => enemy.kind === 'guardian')).toHaveLength(1);
    expect(validateGameState(viaJson(next))).toBeNull();
  });
});

describe('the guard stance is saved only on the Guardian (3.3, review point 1)', () => {
  it('createEnemy gives the Guardian a fresh stance and no other kind the key at all', () => {
    expect(createEnemy('guardian', 1, { x: 1, y: 1 }).guard).toEqual({ actions: 0, active: false });
    for (const kind of ['drone', 'robot', 'mutant', 'hunter', 'overseer'] as const) {
      expect('guard' in createEnemy(kind, 1, { x: 1, y: 1 }), kind).toBe(false);
    }
  });

  it('a JSON round trip of a real run gives back exactly the same state (seeds 1..20)', () => {
    for (const seed of SEEDS.slice(0, 20)) {
      const run = startRun(seed);
      expect(viaJson(run), `seed ${seed}`).toStrictEqual(run);
    }
  });

  /** A saved drone (enemies[0]) and Guardian (enemies[1]), changed by `mutate`, then validated. */
  const corrupt = (mutate: (enemies: Record<string, unknown>[]) => void): string | null => {
    const base = arena(corridor(8), { player: { x: 1, y: 1 }, enemies: [{ kind: 'drone', position: { x: 5, y: 1 } }] });
    const saved = viaJson(withGuardian(base, { x: 2, y: 1 })) as { enemies: Record<string, unknown>[] };
    mutate(saved.enemies);
    return validateGameState(saved);
  };

  it.each([
    ['an ordinary enemy carrying guard: undefined', (e: Record<string, unknown>[]) => (e[0]!.guard = undefined), 'only the guardian has a guard stance'],
    ['an ordinary enemy carrying a stance', (e: Record<string, unknown>[]) => (e[0]!.guard = { actions: 0, active: false }), 'only the guardian has a guard stance'],
    ['a Guardian without its stance', (e: Record<string, unknown>[]) => delete e[1]!.guard, 'guardian guard stance is missing'],
    ['a Guardian with a null stance', (e: Record<string, unknown>[]) => (e[1]!.guard = null), 'guardian guard stance is missing'],
    ['actions out of range', (e: Record<string, unknown>[]) => (e[1]!.guard = { actions: GUARD_CYCLE, active: false }), 'guardian guard actions is invalid'],
    ['actions not a whole number', (e: Record<string, unknown>[]) => (e[1]!.guard = { actions: 0.5, active: false }), 'guardian guard actions is invalid'],
    ['active not a boolean', (e: Record<string, unknown>[]) => (e[1]!.guard = { actions: 0, active: 1 }), 'guardian guard active is invalid'],
    ['active with counted actions', (e: Record<string, unknown>[]) => (e[1]!.guard = { actions: 1, active: true }), 'guardian guard is active but has counted actions'],
  ])('%s is a corrupt save', (_name, mutate, reason) => {
    expect(corrupt(mutate)).toBe(reason);
  });

  it('every legal stance is accepted', () => {
    for (const guard of [{ actions: 0, active: false }, { actions: 1, active: false }, { actions: 2, active: false }, { actions: 0, active: true }]) {
      expect(validateGameState(viaJson(besideGuardian({ guard }))), JSON.stringify(guard)).toBeNull();
    }
  });
});

describe('the defensive stance (3.2, 3.3)', () => {
  // Step 6 balance (approved 2026-12-12): GUARD_CYCLE 3 -> 4, so the fourth action is the stance.
  it('of every four waking actions the fourth is the stance: no move, no attack, one log line', () => {
    // Extra HP so the player survives two full cycles of hits (step 6: cycle is now 4).
    let state = withPlayer(besideGuardian(), { stats: { hp: 90, maxHp: 90 } });
    const hp = () => state.player.stats.hp;
    const hits: boolean[] = [];
    const guards: unknown[] = [];
    for (let i = 0; i < 2 * GUARD_CYCLE; i++) {
      const before = hp();
      const at = guardianOf(state).position;
      const lines = stanceLines(state);
      state = runEnemyPhase(state);
      hits.push(hp() < before);
      guards.push(guardianOf(state).guard);
      if (guardianOf(state).guard!.active) {
        expect(guardianOf(state).position).toEqual(at);
        expect(stanceLines(state)).toBe(lines + 1);
      } else {
        expect(stanceLines(state)).toBe(lines);
      }
    }
    expect(hits).toEqual([true, true, true, false, true, true, true, false]);
    expect(guards).toEqual([
      { actions: 1, active: false },
      { actions: 2, active: false },
      { actions: 3, active: false },
      { actions: 0, active: true },
      { actions: 1, active: false },
      { actions: 2, active: false },
      { actions: 3, active: false },
      { actions: 0, active: true },
    ]);
  });

  it('a Guardian further away does not walk during its stance, and walks again afterwards', () => {
    // Step 6 balance: GUARD_CYCLE is 4, so a count of 3 makes the next action the stance.
    let state = besideGuardian({ guard: { actions: 3, active: false } });
    state = { ...state, enemies: state.enemies.map((enemy) => ({ ...enemy, position: { x: 6, y: 1 } })) };
    state = runEnemyPhase(expectSavable(state));
    expect(guardianOf(state).position).toEqual({ x: 6, y: 1 });
    expect(guardianOf(state).aiState).toBe('chase');
    state = runEnemyPhase(state);
    expect(guardianOf(state).position.x).toBeLessThan(6);
  });

  it('idle phases are not counted', () => {
    const far = withGuardian(arena(corridor(12), { player: { x: 1, y: 1 }, enemies: [] }), { x: 12, y: 1 }, { guard: { actions: 1, active: false } });
    let state = far;
    for (let i = 0; i < 2 * GUARD_CYCLE; i++) state = runEnemyPhase(state);
    expect(guardianOf(state).aiState).toBe('idle');
    expect(guardianOf(state).guard).toEqual({ actions: 1, active: false });
  });

  // Step 6 balance: GUARD_CYCLE is 4, so the pre-stance count is 3 (was 2).
  it('a count of 3 survives a return to idle, and the first action after waking up is the stance (review 2b)', () => {
    // Searching on its last-seen spot with one turn left and no sight of the player: it gives up and goes idle.
    let state = withGuardian(arena(corridor(12), { player: { x: 1, y: 1 }, enemies: [] }), { x: 12, y: 1 }, {
      aiState: 'search',
      lastSeen: { x: 12, y: 1 },
      searchTurnsLeft: 1,
      guard: { actions: 3, active: false },
    });
    state = runEnemyPhase(state);
    expect(guardianOf(state).aiState).toBe('idle');
    expect(guardianOf(state).guard).toEqual({ actions: 3, active: false });
    state = runEnemyPhase(state);
    expect(guardianOf(state).guard).toEqual({ actions: 3, active: false });
    // The player steps into sight: it notices them and its first waking action is the stance.
    state = expectSavable(withPlayer(state, { position: { x: 7, y: 1 } }));
    const hp = state.player.stats.hp;
    state = runEnemyPhase(state);
    expect(guardianOf(state).aiState).toBe('chase');
    expect(guardianOf(state).guard).toEqual({ actions: 0, active: true });
    expect(guardianOf(state).position).toEqual({ x: 12, y: 1 });
    expect(state.player.stats.hp).toBe(hp);
    expect(state.log.at(-2)!.message).toBe(`${NAME} 發現了你！`);
    expect(state.log.at(-1)!.message).toBe(STANCE_LINE);
  });

  it('the stance ends at its next enemy phase, even when that phase is idle', () => {
    const far = withGuardian(arena(corridor(12), { player: { x: 1, y: 1 }, enemies: [] }), { x: 12, y: 1 }, { guard: { actions: 0, active: true } });
    expect(guardianOf(runEnemyPhase(far)).guard).toEqual({ actions: 0, active: false });
  });

  it('during the stance a basic attack deals 1, with a note in the log', () => {
    const guarded = besideGuardian({ guard: { actions: 0, active: true } });
    const after = applyAction(guarded, { type: 'attack', targetId: guardianOf(guarded).id });
    expect(guardianOf(after).hp).toBe(guardianOf(guarded).hp - GUARDED_DAMAGE);
    expect(after.log.at(-1)!.message).toContain(GUARDED_NOTE);
    const open = besideGuardian();
    const normal = applyAction(open, { type: 'attack', targetId: guardianOf(open).id });
    expect(guardianOf(normal).hp).toBeLessThan(guardianOf(open).hp);
    expect(normal.log.at(-1)!.message).not.toContain(GUARDED_NOTE);
  });

  it('a crit is still drawn during the stance (same random state), but the hit deals 1', () => {
    let found = 0;
    for (let i = 0; i < 400 && found < 3; i++) {
      const rngState = new RandomGenerator(`crit-${i}`).getState();
      const setUp = (guard: Enemy['guard']) =>
        withPlayer({ ...besideGuardian({ guard }), rngState }, { equipment: { chip: 'critical-chance' }, stats: { attack: 12 } });
      const open = setUp({ actions: 0, active: false });
      const guarded = setUp({ actions: 0, active: true });
      const openHit = applyAction(open, { type: 'attack', targetId: guardianOf(open).id });
      if (!openHit.log.at(-1)!.message.includes('暴擊')) continue;
      found += 1;
      const guardedHit = applyAction(guarded, { type: 'attack', targetId: guardianOf(guarded).id });
      expect(guardedHit.rngState).toBe(openHit.rngState);
      expect(guardedHit.log.at(-1)!.message).toContain('暴擊');
      expect(guardianOf(guardedHit).hp).toBe(guardianOf(guarded).hp - GUARDED_DAMAGE);
    }
    expect(found).toBe(3);
  });

  it('Power Strike deals 1 during the stance', () => {
    const guarded = withPlayer(besideGuardian({ guard: { actions: 0, active: true } }), { skills: [{ id: 'power-strike', level: 3 }], stats: { energy: 20 } });
    const after = applyAction(guarded, { type: 'useSkill', skill: 'power-strike', targetId: guardianOf(guarded).id });
    expect(guardianOf(after).hp).toBe(guardianOf(guarded).hp - GUARDED_DAMAGE);
    expect(after.log.at(-1)!.message).toContain(GUARDED_NOTE);
  });

  it('a Pulse Wave hitting the Guardian in its stance and a robot: only the Guardian takes 1 (review 2a)', () => {
    const base = arena(corridor(8), { player: { x: 2, y: 1 }, enemies: [{ kind: 'robot', position: { x: 3, y: 1 }, aiState: 'chase', lastSeen: { x: 2, y: 1 } }] });
    const state = withPlayer(
      withGuardian(base, { x: 1, y: 1 }, { aiState: 'chase', lastSeen: { x: 2, y: 1 }, guard: { actions: 0, active: true } }),
      { skills: [{ id: 'pulse-wave', level: 1 }], stats: { energy: 20 } },
    );
    const robot = state.enemies.find((enemy) => enemy.kind === 'robot')!;
    const after = applyAction(state, { type: 'useSkill', skill: 'pulse-wave' });
    expect(guardianOf(after).hp).toBe(guardianOf(state).hp - GUARDED_DAMAGE);
    const robotDamage = calculateDamage(state.player.stats.attack, robot.defense);
    expect(robotDamage).toBeGreaterThan(GUARDED_DAMAGE);
    expect(after.enemies.find((enemy) => enemy.id === robot.id)!.hp).toBe(robot.hp - robotDamage);
  });

  it('ai-malfunction A sends it back to idle but leaves its stance as it was (review 2c)', () => {
    const run = startRun('guardian-calm');
    const room = run.map.rooms.find((r) => r.type === 'event')!;
    const guardian = guardianOf(run);
    const awake = { ...guardian, aiState: 'chase' as const, lastSeen: { ...guardian.position }, guard: { actions: 2, active: false } };
    const state = expectSavable(
      withPlayer(
        {
          ...run,
          enemies: run.enemies.map((enemy) => (enemy.id === guardian.id ? awake : enemy)),
          events: [{ roomId: room.id, kind: 'ai-malfunction', resolved: false }],
          pendingEvent: { roomId: room.id, kind: 'ai-malfunction' },
        },
        { position: roomCenter(room), stats: { energy: 20 } },
      ),
    );
    const after = applyAction(state, { type: 'chooseEvent', option: 'A' });
    expect(guardianOf(after).aiState).toBe('idle');
    expect(guardianOf(after).guard).toEqual({ actions: 2, active: false });
  });

  it('save and load in the middle of a cycle changes nothing that follows', () => {
    for (const guard of [{ actions: 0, active: true }, { actions: 1, active: false }, { actions: 2, active: false }]) {
      const state = besideGuardian({ guard });
      let direct = state;
      let loaded = viaJson(state) as GameState;
      for (let i = 0; i < GUARD_CYCLE + 1; i++) {
        direct = runEnemyPhase(direct);
        loaded = runEnemyPhase(loaded);
      }
      expect(loaded, JSON.stringify(guard)).toStrictEqual(direct);
    }
  });
});

describe('the drop: always one armor or chip (3.2, user decision 2026-12-07)', () => {
  it('can be any of the 3 armors and 4 chips, and nothing else', () => {
    expect([...GUARDIAN_DROPS].sort()).toEqual([...ARMOR_IDS, ...CHIP_IDS].sort());
    const seen = new Set(SEEDS.map((seed) => rollGuardianDrop(seed, 1, 9)));
    expect([...seen].sort()).toEqual([...GUARDIAN_DROPS].sort());
  });

  it('depends only on (seed, floor, id)', () => {
    expect(rollGuardianDrop('a', 1, 5)).toBe(rollGuardianDrop('a', 1, 5));
    const differs = SEEDS.some((seed) => rollGuardianDrop(seed, 1, 5) !== rollGuardianDrop(seed, 2, 5) || rollGuardianDrop(seed, 1, 5) !== rollGuardianDrop(seed, 1, 6));
    expect(differs).toBe(true);
  });

  it('killed in its stance: the drop lies where it fell, and the experience is 20 (review 2d)', () => {
    const state = besideGuardian({ hp: 1, guard: { actions: 0, active: true } });
    const guardian = guardianOf(state);
    const after = applyAction(state, { type: 'attack', targetId: guardian.id });
    expect(after.enemies.some((enemy) => enemy.kind === 'guardian')).toBe(false);
    expect(after.groundItems).toEqual([
      ...state.groundItems,
      { id: state.nextItemId, item: rollGuardianDrop(state.seed, state.floor, guardian.id), position: guardian.position },
    ]);
    expect(SPECIAL_ENEMY_DEFS.guardian.xpReward).toBe(20);
    const expected = grantExperience(state, 20).state.player.stats;
    expect(after.player.stats.experience).toBe(expected.experience);
    expect(after.player.stats.level).toBe(expected.level);
    expect(after.log.at(-1)!.message).toContain(GUARDED_NOTE);
    expect(validateGameState(viaJson(after))).toBeNull();
  });
});
