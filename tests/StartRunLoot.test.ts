import { describe, expect, it } from 'vitest';
import { applyAction, createNewGame, startRun } from '../src/core/GameEngine';
import type { GameState } from '../src/core/GameState';
import { parseSave } from '../src/systems/SaveSystem';
import { spawnLoot } from '../src/world/LootSpawner';
import { generateMap } from '../src/world/MapGenerator';
import saveV2Raw from './fixtures/save-v2.json?raw';
import { SPEC_SEEDS } from './fixtures/seeds';
import { findTile } from './helpers/enemyStates';
import { expectSavable } from './helpers/loadout';

describe('startRun places the first floor\'s items', () => {
  it('exactly where spawnLoot puts them, with no log line of its own (seeds 1..100)', () => {
    for (const seed of SPEC_SEEDS) {
      const run = startRun(seed);
      const base = createNewGame(seed);
      const loot = spawnLoot(seed, 1, base.map);
      expect(run.groundItems, seed).toEqual(loot.items);
      expect(run.nextItemId, seed).toBe(loot.nextItemId);
      expect(run.log, seed).toEqual(base.log);
    }
  });

  it('createNewGame itself stays an empty floor: no enemies, no items', () => {
    const base = createNewGame('empty');
    expect(base.enemies).toEqual([]);
    expect(base.groundItems).toEqual([]);
    expect(base.nextItemId).toBe(1);
  });
});

describe('changing floor replaces the items', () => {
  it('the new floor gets its own items from the seed and floor number; the old ones are gone', () => {
    for (const seed of ['descend-a', 'descend-b', '7']) {
      const run = startRun(seed, 2);
      const onExit: GameState = {
        ...run,
        enemies: [],
        floorBossDefeated: true,
        player: { ...run.player, position: findTile(run.map, 'exit') },
      };
      const next = applyAction(onExit, { type: 'endTurn' });
      expect(next.floor, seed).toBe(2);
      const expected = spawnLoot(seed, 2, generateMap(seed, { floor: 2 }));
      expect(next.groundItems, seed).toEqual(expected.items);
      expect(next.nextItemId, seed).toBe(expected.nextItemId);
      expect(next.groundItems, seed).not.toEqual(run.groundItems);
      expectSavable(next);
    }
  });
});

describe('a version-2 save has no items on its floor (D15)', () => {
  it('continuing to play it, moving and ending turns, never grows items out of nothing', () => {
    const parsed = parseSave(saveV2Raw);
    if (parsed.kind !== 'ok') throw new Error('fixture must load');
    let state = parsed.state;
    expect(state.groundItems).toEqual([]);
    const moves = ['up', 'right', 'down', 'left'] as const;
    for (let i = 0; i < 24 && state.status === 'playing'; i++) {
      state = i % 4 === 3 ? applyAction(state, { type: 'endTurn' }) : applyAction(state, { type: 'move', direction: moves[i % 4]! });
      expect(state.groundItems, `step ${i}`).toEqual([]);
      expect(state.nextItemId).toBe(1);
    }
  });
});
