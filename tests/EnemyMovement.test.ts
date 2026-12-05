import { describe, expect, it } from 'vitest';
import { applyAction, startRun, type GameAction } from '../src/core/GameEngine';
import type { GameState } from '../src/core/GameState';
import { DIRECTIONS, manhattan, step } from '../src/core/geometry';
import { validateGameState } from '../src/systems/SaveSchema';
import { getTile, isPassable, tileIndex } from '../src/world/GameMap';
import { distanceField } from '../src/world/Pathfinding';
import { SPEC_SEEDS } from './fixtures/seeds';
import { arena } from './helpers/arena';

/** A fixed, repeatable script: walk in a pattern, hit whatever is next to the player, end the turn. */
function scriptFor(state: GameState, turn: number): GameAction[] {
  const actions: GameAction[] = [];
  for (let i = 0; i < 4; i++) {
    const direction = DIRECTIONS[(turn + i) % 4]!;
    if (isPassable(state.map, step(state.player.position, direction))) actions.push({ type: 'move', direction });
  }
  const adjacent = state.enemies.find((e) => manhattan(e.position, state.player.position) <= 1);
  if (adjacent) actions.push({ type: 'attack', targetId: adjacent.id });
  actions.push({ type: 'endTurn' });
  return actions;
}

function checkEnemies(before: GameState, after: GameState, label: string): void {
  const taken = new Set<number>([tileIndex(after.map, after.player.position)]);
  const distance = new Map(before.enemies.map((e) => [e.id, distanceField(before.map, e.position)]));
  for (const enemy of after.enemies) {
    const at = `${label} enemy ${enemy.id}`;
    expect(getTile(after.map, enemy.position), at).toBe('floor'); // not a wall, not the exit
    const index = tileIndex(after.map, enemy.position);
    expect(taken.has(index), `${at} shares a tile`).toBe(false);
    taken.add(index);
    const old = before.enemies.find((e) => e.id === enemy.id);
    if (old) {
      // Walls only block here, so this is the shortest possible walk: an enemy that went through a
      // wall, or further than its speed allows, would be more than `speed` steps from where it began.
      const walked = distance.get(enemy.id)![index] ?? -1;
      expect(walked, `${at} moved from ${JSON.stringify(old.position)}`).toBeGreaterThanOrEqual(0);
      expect(walked, `${at} walked more than its speed`).toBeLessThanOrEqual(old.speed);
    }
    if (enemy.aiState !== 'idle') expect(enemy.lastSeen, `${at} is ${enemy.aiState} without a last seen spot`).not.toBeNull();
  }
}

describe('enemy movement and state over real runs (seeds 1..100)', () => {
  it('enemies stay on free floor, never share a tile, never outrun their speed, and every state can be saved', () => {
    for (const seed of SPEC_SEEDS) {
      let state = startRun(seed);
      for (let turn = 0; turn < 15 && state.status === 'playing'; turn++) {
        for (const action of scriptFor(state, turn)) {
          const before = state;
          state = applyAction(state, action);
          expect(validateGameState(JSON.parse(JSON.stringify(state))), `seed ${seed} turn ${turn} ${action.type}`).toBeNull();
          if (action.type === 'endTurn') checkEnemies(before, state, `seed ${seed} turn ${turn}`);
        }
      }
    }
  });

  it('a player who just stands still: the same guarantees hold, and the enemies do find them', () => {
    let reached = 0;
    for (const seed of SPEC_SEEDS) {
      let state = startRun(seed);
      for (let turn = 0; turn < 25 && state.status === 'playing'; turn++) {
        const before = state;
        state = applyAction(state, { type: 'endTurn' });
        checkEnemies(before, state, `seed ${seed} turn ${turn}`);
        expect(validateGameState(JSON.parse(JSON.stringify(state))), `seed ${seed} turn ${turn}`).toBeNull();
      }
      if (state.enemies.some((e) => e.aiState !== 'idle') || state.status === 'lost') reached += 1;
    }
    // Sanity check that the test exercises something. Measured when this was written: 32 of the 100
    // seeds end with the enemies awake or the player down (all 32 are "player down": enemies that never
    // notice the player stay idle). The floor is about 80% of that, so a real drop in how often enemies
    // find a standing player gets noticed.
    expect(reached).toBeGreaterThanOrEqual(26);
  });

  it('ids never change and no enemy is added or removed by the enemy phase', () => {
    for (const seed of SPEC_SEEDS.slice(0, 30)) {
      const first = startRun(seed);
      let state = first;
      for (let turn = 0; turn < 10 && state.status === 'playing'; turn++) state = applyAction(state, { type: 'endTurn' });
      expect(state.enemies.map((e) => e.id), `seed ${seed}`).toEqual(first.enemies.map((e) => e.id));
      expect(state.nextEnemyId).toBe(first.nextEnemyId);
    }
  });

  it('the enemy phase never touches the random number generator', () => {
    for (const seed of SPEC_SEEDS.slice(0, 30)) {
      let state = startRun(seed);
      const rng = state.rngState;
      for (let turn = 0; turn < 15 && state.status === 'playing'; turn++) {
        for (const action of scriptFor(state, turn)) state = applyAction(state, action);
      }
      expect(state.rngState, `seed ${seed}`).toBe(rng);
    }
  });

  it('is deterministic: the same seed and the same script give the same state after every turn', () => {
    for (const seed of SPEC_SEEDS.slice(0, 30)) {
      const play = (): GameState[] => {
        let state = startRun(seed);
        const states: GameState[] = [];
        for (let turn = 0; turn < 12 && state.status === 'playing'; turn++) {
          for (const action of scriptFor(state, turn)) state = applyAction(state, action);
          states.push(state);
        }
        return states;
      };
      expect(play(), `seed ${seed}`).toEqual(play());
    }
  });
});

describe('cost of an enemy phase', () => {
  // Measured when this was written (20 enemies, all searching, on a 62×32 open map): a median of about
  // 23 ms per phase, up to ~27 ms. (Before the enemy lookup was turned into a set it was about 34 ms.)
  // The ceiling is deliberately generous: it only guards against order-of-magnitude regressions.
  // If it ever fails, run it again first to rule out machine noise, then look for a real slowdown.
  it('20 enemies on a large open map: the median phase takes under 100 ms', () => {
    const rows = ['#'.repeat(62), ...Array.from({ length: 30 }, () => `#${'.'.repeat(60)}#`), '#'.repeat(62)];
    const enemies = Array.from({ length: 20 }, (_, i) => ({
      kind: (['robot', 'hunter', 'mutant', 'drone'] as const)[i % 4]!,
      position: { x: 3 + i * 2, y: 3 + (i % 5) * 5 },
      aiState: 'search' as const,
      lastSeen: { x: 58, y: 28 },
      searchTurnsLeft: 3,
    }));
    const state = arena(rows, { player: { x: 2, y: 30 }, enemies });
    const times: number[] = [];
    for (let run = 0; run < 15; run++) {
      const started = performance.now();
      applyAction(state, { type: 'endTurn' });
      times.push(performance.now() - started);
    }
    times.sort((a, b) => a - b);
    expect(times[Math.floor(times.length / 2)]).toBeLessThan(100);
  });
});
