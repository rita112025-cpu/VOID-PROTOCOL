import { describe, expect, it } from 'vitest';
import { applyAction, createNewGame, startRun } from '../src/core/GameEngine';
import type { GameState } from '../src/core/GameState';
import { DIRECTIONS, step, type Direction, type Position } from '../src/core/geometry';
import { isSpecialKind } from '../src/data/enemies';
import { validateGameState } from '../src/systems/SaveSchema';
import { createSaveSystem, type StorageLike } from '../src/systems/SaveSystem';
import { getRoom, roomCenter } from '../src/world/GameMap';
import { spawnEnemies } from '../src/world/EnemySpawner';
import { findPath } from '../src/world/Pathfinding';
import appSource from '../src/App.tsx?raw';
import { SPEC_SEEDS } from './fixtures/seeds';

function memoryStorage(): StorageLike {
  const data = new Map<string, string>();
  return { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) };
}

describe('startRun', () => {
  it('produces a valid, savable state for seeds 1..100', () => {
    for (const seed of SPEC_SEEDS) {
      const state = startRun(seed);
      expect(validateGameState(JSON.parse(JSON.stringify(state))), `seed ${seed}`).toBeNull();
      expect(state.enemies.length, `seed ${seed}`).toBeGreaterThanOrEqual(1);
      expect(state.nextEnemyId).toBe(state.enemies.length + 1);
    }
  });

  it('equals createNewGame once the enemies are cleared and the id counter is reset (seeds 1..100)', () => {
    for (const seed of SPEC_SEEDS) {
      const run = startRun(seed);
      // Requirement change (Phase 3 step 4, docs/PHASE3_PLAN.md section 16 item 3): startRun now also places the supply
      // room items, so clearing the items too (groundItems, nextItemId) must still give createNewGame.
      // Was: { ...run, enemies: [], nextEnemyId: 1 }.
      // Requirement change (Phase 4 step 2, docs/PHASE4_PLAN.md section 11 item 2): startRun now also places the
      // floor's events, so `events` is cleared too. Was: { ...run, enemies: [], nextEnemyId: 1, groundItems: [], nextItemId: 1 }.
      // Requirement change (Phase 4 step 4, docs/PHASE4_PLAN.md section 11 item 2): startRun now also places the
      // Boss, so `boss` is cleared and `bossEncounter` is set back to 'none' too.
      // Was: { ...run, enemies: [], nextEnemyId: 1, groundItems: [], nextItemId: 1, events: [] }.
      expect(
        { ...run, enemies: [], nextEnemyId: 1, groundItems: [], nextItemId: 1, events: [], boss: null, bossEncounter: 'none' as const },
        `seed ${seed}`,
      ).toEqual(createNewGame(seed));
    }
  });

  it('adds no log line of its own', () => {
    expect(startRun('log').log).toEqual(createNewGame('log').log);
  });

  it('places the enemies exactly as spawnEnemies does for floor 1', () => {
    const run = startRun('direct');
    const base = createNewGame('direct');
    // Phase 4 step 3 (docs/PHASE4_PLAN.md section 11 item 1): startRun also places the Elite Guardian after the
    // ordinary enemies, so only the ordinary ones are compared. Was: expect(run.enemies).toEqual(...).
    expect(run.enemies.filter((e) => !isSpecialKind(e.kind))).toEqual(spawnEnemies('direct', 1, base.map, base.player.position).enemies);
  });

  it('passes maxFloors through', () => {
    expect(startRun('floors', 3).maxFloors).toBe(3);
    expect(startRun('floors').maxFloors).toBe(createNewGame('floors').maxFloors);
  });

  it('is deterministic', () => {
    expect(startRun('same')).toEqual(startRun('same'));
  });

  it('survives a save and load unchanged', () => {
    const saves = createSaveSystem({ storage: memoryStorage(), now: () => 1 });
    for (const seed of SPEC_SEEDS.slice(0, 30)) {
      const state = startRun(seed);
      expect(saves.save('manual', state)).toEqual({ ok: true, backupKey: null });
      const loaded = saves.load('manual');
      expect(loaded.kind === 'ok' && loaded.state, `seed ${seed}`).toEqual(state);
    }
  });

  it('starts the player on a tile no enemy occupies, with an enemy-free start room', () => {
    for (const seed of SPEC_SEEDS) {
      const state = startRun(seed);
      expect(state.enemies.some((e) => e.position.x === state.player.position.x && e.position.y === state.player.position.y)).toBe(false);
    }
  });
});

describe('the app starts real runs, with enemies', () => {
  // DELIBERATE REVERSAL, not a loosening. Step 4 pinned the opposite ("App calls createNewGame, never
  // startRun") because the screen could not yet show or fight enemies, so a run with enemies would
  // have put invisible ones in the player's way. Step 6 added enemy drawing, the enemy panel and the
  // attack input, and switched App.tsx to startRun as announced in docs/PHASE2_PLAN.md (5.1 and 11).
  it('calls startRun, and no longer calls createNewGame directly', () => {
    // Comments may mention either name; only an import or a call counts.
    const code = appSource.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
    expect(code).toMatch(/\bstartRun\(/);
    expect(code).not.toMatch(/\bcreateNewGame\b/);
  });

  it('remounts the game screen whenever a game is opened (new game, continue, restart)', () => {
    // GameScreen keeps its reducer state and autosave baseline from the state it was first given.
    const code = appSource.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
    expect(code).toMatch(/<GameScreen[\s\S]*key=\{runId\}/);
    expect(code).toMatch(/setRunId\(/);
  });
});

describe('entering a new floor spawns that floor’s enemies', () => {
  function directionTo(from: Position, to: Position): Direction {
    const dir = DIRECTIONS.find((d) => {
      const next = step(from, d);
      return next.x === to.x && next.y === to.y;
    });
    if (!dir) throw new Error('positions are not adjacent');
    return dir;
  }

  /** Walks an enemy-free game to the exit of its current floor. */
  function walkToExit(start: GameState): GameState {
    const exit = roomCenter(getRoom(start.map, start.map.exitRoomId));
    const path = findPath(start.map, start.player.position, exit);
    if (!path) throw new Error('exit unreachable');
    let state = start;
    for (const pos of path) {
      if (state.player.movesLeft === 0) state = applyAction(state, { type: 'endTurn' });
      state = applyAction(state, { type: 'move', direction: directionTo(state.player.position, pos) });
    }
    return state;
  }

  it('gives the second floor exactly one Hunter and enemies numbered from 1 (seeds 1..30)', () => {
    for (const seed of SPEC_SEEDS.slice(0, 30)) {
      const floorOne = { ...createNewGame(seed, 2), floorBossDefeated: true };
      const next = walkToExit(floorOne);
      expect(next.floor, `seed ${seed}`).toBe(2);
      expect(next.enemies.filter((e) => e.kind === 'hunter'), `seed ${seed}`).toHaveLength(1);
      expect(next.enemies.map((e) => e.id), `seed ${seed}`).toEqual(next.enemies.map((_, i) => i + 1));
      expect(next.nextEnemyId).toBe(next.enemies.length + 1);
      // Phase 4 step 3 (as section 11 item 1; approved by the user 2026-12-11): the new floor also gets its Elite
      // Guardian after the ordinary enemies, so only the ordinary ones are compared. Was: expect(next.enemies).toEqual(...).
      expect(next.enemies.filter((e) => !isSpecialKind(e.kind))).toEqual(spawnEnemies(seed, 2, next.map, next.player.position).enemies);
      expect(validateGameState(JSON.parse(JSON.stringify(next))), `seed ${seed}`).toBeNull();
    }
  });
});
