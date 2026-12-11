import { describe, expect, it } from 'vitest';
import { applyAction, createNewGame } from '../src/core/GameEngine';
import { DIRECTIONS, step } from '../src/core/geometry';
import { isSpecialKind } from '../src/data/enemies';
import { ATTACKS_PER_TURN } from '../src/entities/Player';
import { isPassable } from '../src/world/GameMap';
import { spawnEnemies } from '../src/world/EnemySpawner';
import { findTile, stateWithEnemies } from './helpers/enemyStates';

/** Phase 2 additions to the engine state (kept apart from the Phase 1 GameEngine tests). */
describe('GameEngine state, Phase 2 fields', () => {
  it('a new game starts with no enemies, id counter 1 and a full attack allowance', () => {
    const state = createNewGame('v2-start');
    expect(state.enemies).toEqual([]);
    expect(state.nextEnemyId).toBe(1);
    expect(state.player.attacksLeft).toBe(ATTACKS_PER_TURN);
  });

  it('ending the turn restores the attack allowance', () => {
    const base = createNewGame('v2-turn');
    const spent = { ...base, player: { ...base.player, attacksLeft: 0 } };
    expect(applyAction(spent, { type: 'endTurn' }).player.attacksLeft).toBe(ATTACKS_PER_TURN);
  });

  // Step 2 wrote this as "the enemy list is untouched (no enemy phase yet)". Step 5 added the
  // enemy phase, so enemies may now move and change state; what must still hold is that
  // nobody is added or removed, ids stay put, and the id counter is not touched.
  it('ending the turn keeps every enemy, its id and the id counter (the enemy phase only changes their state)', () => {
    const state = stateWithEnemies('v2-keep', 3);
    const next = applyAction(state, { type: 'endTurn' });
    expect(next.enemies.map((e) => e.id)).toEqual(state.enemies.map((e) => e.id));
    expect(next.enemies.map((e) => e.kind)).toEqual(state.enemies.map((e) => e.kind));
    expect(next.nextEnemyId).toBe(state.nextEnemyId);
  });

  // Step 2 wrote this as "the new floor has no enemies". Step 4 changed the requirement
  // (a new floor gets its own enemies), so the enemy assertion below changed with it; the
  // attacksLeft assertion is unchanged, and nothing was loosened.
  it('entering a new floor restores attacks and replaces the previous floor enemies with the new floor ones', () => {
    const base = stateWithEnemies('v2-floor', 2);
    const state = {
      ...createNewGame('v2-floor', 2),
      floorBossDefeated: true,
      enemies: base.enemies,
      nextEnemyId: base.nextEnemyId,
    };
    // Stand next to the exit with the allowance spent, then step onto the exit.
    const exit = findTile(state.map, 'exit');
    const dir = DIRECTIONS.find((d) => isPassable(state.map, step(exit, d)));
    if (!dir) throw new Error('exit has no passable neighbour');
    const opposite = { up: 'down', down: 'up', left: 'right', right: 'left' } as const;
    const beside = step(exit, dir);
    const ready = { ...state, player: { ...state.player, position: beside, movesLeft: 4, attacksLeft: 0 } };

    const next = applyAction(ready, { type: 'move', direction: opposite[dir] });
    expect(next.floor).toBe(2);
    expect(next.player.attacksLeft).toBe(ATTACKS_PER_TURN);
    const expected = spawnEnemies(state.seed, 2, next.map, next.player.position);
    // Phase 4 step 3 (as PHASE4_PLAN section 11 item 1; approved by the user 2026-12-11): the new floor also gets its
    // Elite Guardian after the ordinary enemies, so only the ordinary ones are compared. Was: expect(next.enemies).toEqual(...).
    expect(next.enemies.filter((e) => !isSpecialKind(e.kind))).toEqual(expected.enemies);
    // Phase 4 step 3 (approved by the user 2026-12-11): the special enemies take the ids after the ordinary ones.
    // Was: expect(next.nextEnemyId).toBe(expected.nextEnemyId).
    expect(next.nextEnemyId).toBe(expected.nextEnemyId + next.enemies.filter((e) => isSpecialKind(e.kind)).length);
    // Nothing from the floor that was left is carried over: ids restart at 1.
    expect(next.enemies.map((e) => e.id)).toEqual(next.enemies.map((_, i) => i + 1));
  });
});
