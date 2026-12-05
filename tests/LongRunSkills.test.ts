import { describe, expect, it } from 'vitest';
import { applyAction, startRun, type GameAction } from '../src/core/GameEngine';
import type { GameState } from '../src/core/GameState';
import { DIRECTIONS, manhattan, step } from '../src/core/geometry';
import { XP_TO_NEXT } from '../src/data/balance';
import { validateGameState } from '../src/systems/SaveSchema';
import { getTile, isPassable, tileIndex } from '../src/world/GameMap';
import { distanceField } from '../src/world/Pathfinding';
import { withPlayer } from './helpers/loadout';

/**
 * The whole-run checks of EnemyMovement.test.ts, carried on past level-ups:
 * that file's script stops at a skill offer (every later action is refused),
 * this one picks the first offered skill and keeps playing, so long runs with
 * skills and levels are covered too. EnemyMovement.test.ts itself is unchanged.
 */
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
    expect(getTile(after.map, enemy.position), at).toBe('floor');
    const index = tileIndex(after.map, enemy.position);
    expect(taken.has(index), `${at} shares a tile`).toBe(false);
    taken.add(index);
    const old = before.enemies.find((e) => e.id === enemy.id);
    if (old) {
      const walked = distance.get(enemy.id)![index] ?? -1;
      expect(walked, `${at} walked`).toBeGreaterThanOrEqual(0);
      expect(walked, `${at} walked more than its speed`).toBeLessThanOrEqual(old.speed);
    }
  }
}

const SEEDS = Array.from({ length: 30 }, (_, i) => String(i + 1));
const tally = { offers: 0, chosen: 0, levelUps: 0, crits: 0, enemyPhasesAfterLevelUp: 0 };

/** Plays `turns` turns; whenever a skill offer is waiting, the first offered skill is chosen. */
function play(start: GameState, turns: number, label: string, critChip: boolean): void {
  let state = start;
  let leveled = false;
  for (let turn = 0; turn < turns && state.status === 'playing'; turn++) {
    const queue = scriptFor(state, turn);
    while (queue.length > 0 && state.status === 'playing') {
      let action = queue.shift()!;
      if (state.player.skillOffer !== null) {
        tally.offers += 1;
        queue.unshift(action);
        action = { type: 'chooseSkill', skill: state.player.skillOffer[0]! };
        tally.chosen += 1;
      }
      const before = state;
      state = applyAction(state, action);
      expect(validateGameState(JSON.parse(JSON.stringify(state))), `${label} turn ${turn} ${action.type}`).toBeNull();
      if (state.player.stats.level > before.player.stats.level) {
        tally.levelUps += 1;
        leveled = true;
      }
      if (leveled && action.type === 'endTurn' && state.turn > before.turn) tally.enemyPhasesAfterLevelUp += 1;
      // The run's random numbers move only for a basic attack with a crit chance, never otherwise.
      if (state.rngState !== before.rngState) {
        expect(critChip && action.type === 'attack', `${label} turn ${turn}: rngState moved on ${action.type}`).toBe(true);
        tally.crits += 1;
      }
      if (action.type === 'endTurn') checkEnemies(before, state, `${label} turn ${turn}`);
    }
  }
}

describe('long runs go on past level-ups, choosing skills as they come', () => {
  it.each(SEEDS)('seed %s: with an Energy Blade, one kill short of level 2', (seed) => {
    const start = withPlayer(startRun(seed), { equipment: { weapon: 'energy-blade' }, stats: { experience: XP_TO_NEXT[0]! - 1 } });
    play(start, 25, `seed ${seed}`, false);
  });

  it.each(SEEDS)('seed %s: the same with a crit chip (random numbers only on attacks)', (seed) => {
    const start = withPlayer(startRun(seed), { equipment: { weapon: 'energy-blade', chip: 'critical-chance' }, stats: { experience: XP_TO_NEXT[0]! - 1 } });
    play(start, 25, `seed ${seed} crit`, true);
  });

  it('the runs above really levelled up, chose skills and drew random numbers', () => {
    expect(tally.levelUps, JSON.stringify(tally)).toBeGreaterThan(5);
    expect(tally.chosen, JSON.stringify(tally)).toBeGreaterThan(5);
    expect(tally.crits, JSON.stringify(tally)).toBeGreaterThan(0);
    // After a level-up the runs keep going: enemy phases are still played (the old script would stop there).
    expect(tally.enemyPhasesAfterLevelUp, JSON.stringify(tally)).toBeGreaterThan(100);
  });
});
