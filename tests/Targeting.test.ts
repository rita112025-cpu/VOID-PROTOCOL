import { describe, expect, it } from 'vitest';
import { enemyAt, enemyIsInRange, nearestTarget } from '../src/combat/targeting';
import { arena, corridor } from './helpers/arena';

const player = { x: 5, y: 1 };

describe('nearestTarget (the F key)', () => {
  it('is null when no enemy is within reach', () => {
    const state = arena(corridor(12), { player, enemies: [{ kind: 'robot', position: { x: 8, y: 1 } }] });
    expect(nearestTarget(state)).toBeNull();
  });

  it('is null when there are no enemies at all', () => {
    expect(nearestTarget(arena(corridor(12), { player, enemies: [] }))).toBeNull();
  });

  it('picks the adjacent enemy and ignores far ones, whatever their ids', () => {
    const state = arena(corridor(12), {
      player,
      enemies: [
        { kind: 'robot', id: 1, position: { x: 9, y: 1 } },
        { kind: 'drone', id: 2, position: { x: 3, y: 1 } },
        { kind: 'mutant', id: 7, position: { x: 6, y: 1 } },
      ],
    });
    expect(nearestTarget(state)).toBe(7);
  });

  it('breaks a tie between equally near enemies by the lowest id', () => {
    const state = arena(corridor(12), {
      player,
      enemies: [
        { kind: 'robot', id: 2, position: { x: 6, y: 1 } },
        { kind: 'robot', id: 4, position: { x: 4, y: 1 } },
      ],
    });
    expect(nearestTarget(state)).toBe(2);
  });

  it('does not depend on the order of the enemy list', () => {
    const base = arena(corridor(12), {
      player,
      enemies: [
        { kind: 'robot', id: 2, position: { x: 4, y: 1 } },
        { kind: 'robot', id: 4, position: { x: 6, y: 1 } },
      ],
    });
    expect(nearestTarget({ ...base, enemies: [...base.enemies].reverse() })).toBe(2);
  });

  it('does not change the state', () => {
    const state = arena(corridor(12), { player, enemies: [{ kind: 'robot', position: { x: 6, y: 1 } }] });
    const snapshot = structuredClone(state);
    nearestTarget(state);
    expect(state).toEqual(snapshot);
  });
});

describe('enemyAt and enemyIsInRange', () => {
  const state = arena(corridor(12), {
    player,
    enemies: [
      { kind: 'robot', id: 1, position: { x: 6, y: 1 } },
      { kind: 'drone', id: 2, position: { x: 9, y: 1 } },
    ],
  });

  it('finds the enemy on a tile, and nothing on an empty tile or a wall', () => {
    expect(enemyAt(state, { x: 9, y: 1 })?.id).toBe(2);
    expect(enemyAt(state, { x: 8, y: 1 })).toBeUndefined();
    expect(enemyAt(state, { x: 0, y: 0 })).toBeUndefined();
  });

  it('only an adjacent enemy is in range (reach 1)', () => {
    expect(enemyIsInRange(state, state.enemies[0]!)).toBe(true);
    expect(enemyIsInRange(state, state.enemies[1]!)).toBe(false);
  });

  it('a diagonal neighbour is out of range (Manhattan distance 2)', () => {
    const diagonal = arena(['#####', '#...#', '#...#', '#####'], { player: { x: 1, y: 1 }, enemies: [{ kind: 'robot', position: { x: 2, y: 2 } }] });
    expect(enemyIsInRange(diagonal, diagonal.enemies[0]!)).toBe(false);
    expect(nearestTarget(diagonal)).toBeNull();
  });
});
