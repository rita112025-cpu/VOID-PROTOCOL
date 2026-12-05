import { describe, expect, it } from 'vitest';
import { isLowHealth, occupancyTester, perceivesPlayer, planEnemyAction } from '../src/combat/EnemyAI';
import { ENEMY_DEFS, SEARCH_TURNS, type EnemyKind } from '../src/data/enemies';
import { mapFrom } from './helpers/asciiMap';
import { arena, corridor, enemyById } from './helpers/arena';

describe('occupancyTester', () => {
  const map = mapFrom(['#####', '#...#', '#####']); // 5 wide, 3 high: tile (4, 0) has index 4

  it('reports the tiles that are held, and only those', () => {
    const occupied = occupancyTester(map, [{ x: 1, y: 1 }, { x: 3, y: 1 }]);
    expect(occupied({ x: 1, y: 1 })).toBe(true);
    expect(occupied({ x: 3, y: 1 })).toBe(true);
    expect(occupied({ x: 2, y: 1 })).toBe(false);
  });

  it('never reports a tile outside the map, even when its index folds onto a held tile', () => {
    // (-1, 1) has index 1 * 5 - 1 = 4, which is the held tile (4, 0); (5, 0) has index 5, which is the tile (0, 1).
    const occupied = occupancyTester(map, [{ x: 4, y: 0 }, { x: 0, y: 1 }]);
    expect(occupied({ x: -1, y: 1 })).toBe(false);
    expect(occupied({ x: 5, y: 0 })).toBe(false);
    expect(occupied({ x: 0, y: -1 })).toBe(false);
    expect(occupied({ x: 4, y: 0 })).toBe(true);
  });

  it('ignores held positions outside the map instead of marking a wrong tile', () => {
    const occupied = occupancyTester(map, [{ x: -1, y: 1 }]);
    expect(occupied({ x: 4, y: 0 })).toBe(false);
  });
});

describe('isLowHealth: hp * 100 <= maxHp * 35, in whole numbers', () => {
  it.each([
    [30, 10, true],
    [30, 11, false],
    [20, 7, true],
    [20, 8, false],
    [100, 35, true],
    [100, 36, false],
    [33, 11, true],
    [33, 12, false],
    [30, 0, true],
    [30, 30, false],
  ])('maxHp %i, hp %i → %s', (maxHp, hp, expected) => {
    expect(isLowHealth(hp, maxHp)).toBe(expected);
  });
});

describe('sight-based perception (Drone, Robot, Mutant)', () => {
  // A long open corridor: the enemy at x=1, the player `range` or `range + 1` tiles away.
  const SIGHT_KINDS: EnemyKind[] = ['drone', 'robot', 'mutant'];

  it.each(SIGHT_KINDS)('%s notices the player at exactly its sense range, but not one tile further', (kind) => {
    const range = ENEMY_DEFS[kind].senseRange;
    const rows = corridor(range + 4);
    const at = arena(rows, { player: { x: 1 + range, y: 1 }, enemies: [{ kind, position: { x: 1, y: 1 } }] });
    const beyond = arena(rows, { player: { x: 2 + range, y: 1 }, enemies: [{ kind, position: { x: 1, y: 1 } }] });
    expect(perceivesPlayer(at, enemyById(at, 1))).toBe(true);
    expect(perceivesPlayer(beyond, enemyById(beyond, 1))).toBe(false);
  });

  it.each(SIGHT_KINDS)('%s does not notice a player inside its range when a wall blocks the view', (kind) => {
    const rows = ['#######', '#..#..#', '#######'];
    const state = arena(rows, { player: { x: 5, y: 1 }, enemies: [{ kind, position: { x: 1, y: 1 } }] });
    expect(perceivesPlayer(state, enemyById(state, 1))).toBe(false);
  });
});

describe('path-based perception (Hunter): walking distance, no line of sight', () => {
  const hunter = ENEMY_DEFS.hunter;

  it('notices the player at walking distance 20, not at 21', () => {
    const rows = corridor(hunter.senseRange + 3);
    const at = arena(rows, { player: { x: 1 + hunter.senseRange, y: 1 }, enemies: [{ kind: 'hunter', position: { x: 1, y: 1 } }] });
    const beyond = arena(rows, { player: { x: 2 + hunter.senseRange, y: 1 }, enemies: [{ kind: 'hunter', position: { x: 1, y: 1 } }] });
    expect(perceivesPlayer(at, enemyById(at, 1))).toBe(true);
    expect(perceivesPlayer(beyond, enemyById(beyond, 1))).toBe(false);
  });

  /** Two rows split by a wall with one gap at column `gap`: the Hunter above, the player directly below it. */
  function splitRooms(gap: number): string[] {
    const solid = '#'.repeat(40);
    const row = `#${'.'.repeat(38)}#`;
    const divider = `#${Array.from({ length: 38 }, (_, i) => (i + 1 === gap ? '.' : '#')).join('')}#`;
    return [solid, row, divider, row, solid];
  }

  it('measures the walk, not the straight-line distance: 2 tiles apart through a wall, 20 or 22 steps round it', () => {
    // Gap at column 10: 9 steps across, 2 down, 9 back = 20 (noticed). Gap at 11: 10 + 2 + 10 = 22 (not).
    for (const [gap, expected] of [
      [10, true],
      [11, false],
    ] as const) {
      const state = arena(splitRooms(gap), { player: { x: 1, y: 3 }, enemies: [{ kind: 'hunter', position: { x: 1, y: 1 } }] });
      expect(perceivesPlayer(state, enemyById(state, 1)), `gap at ${gap}`).toBe(expected);
    }
  });

  it('cannot notice a player it cannot walk to at all', () => {
    const sealed = ['#####', '#...#', '#####', '#...#', '#####'];
    const state = arena(sealed, { player: { x: 1, y: 3 }, enemies: [{ kind: 'hunter', position: { x: 1, y: 1 } }] });
    expect(perceivesPlayer(state, enemyById(state, 1))).toBe(false);
  });

  it('does not need line of sight: it notices a player behind a wall within walking range', () => {
    const rows = ['#######', '#..#..#', '#..#..#', '#.....#', '#######'];
    const state = arena(rows, { player: { x: 5, y: 1 }, enemies: [{ kind: 'hunter', position: { x: 1, y: 1 } }] });
    expect(perceivesPlayer(state, enemyById(state, 1))).toBe(true);
  });
});

describe('the idle / chase / search state machine (one decision at a time)', () => {
  const open = corridor(30);

  it('an idle enemy that sees nothing stays idle and does nothing', () => {
    const state = arena(open, { player: { x: 30, y: 1 }, enemies: [{ kind: 'robot', position: { x: 1, y: 1 } }] });
    const plan = planEnemyAction(state, enemyById(state, 1));
    expect(plan).toEqual({ aiState: 'idle', lastSeen: null, searchTurnsLeft: 0, steps: [], attack: false, noticed: false });
  });

  it('an idle enemy that sees the player starts chasing and remembers where they stand', () => {
    const state = arena(open, { player: { x: 5, y: 1 }, enemies: [{ kind: 'robot', position: { x: 1, y: 1 } }] });
    const plan = planEnemyAction(state, enemyById(state, 1));
    expect(plan.aiState).toBe('chase');
    expect(plan.lastSeen).toEqual({ x: 5, y: 1 });
    expect(plan.noticed).toBe(true);
    expect(plan.searchTurnsLeft).toBe(0);
  });

  it('a chasing enemy that still sees the player updates what it remembers', () => {
    const state = arena(open, {
      player: { x: 6, y: 1 },
      enemies: [{ kind: 'robot', position: { x: 2, y: 1 }, aiState: 'chase', lastSeen: { x: 3, y: 1 } }],
    });
    const plan = planEnemyAction(state, enemyById(state, 1));
    expect(plan.aiState).toBe('chase');
    expect(plan.lastSeen).toEqual({ x: 6, y: 1 });
    expect(plan.noticed).toBe(false);
  });

  it('a chasing enemy that lost the player (and the player is healthy) starts searching, keeping the old spot', () => {
    const state = arena(open, {
      player: { x: 30, y: 1 },
      enemies: [{ kind: 'robot', position: { x: 2, y: 1 }, aiState: 'chase', lastSeen: { x: 9, y: 1 } }],
    });
    const plan = planEnemyAction(state, enemyById(state, 1));
    expect(plan.aiState).toBe('search');
    expect(plan.lastSeen).toEqual({ x: 9, y: 1 });
    expect(plan.searchTurnsLeft).toBe(SEARCH_TURNS);
  });

  it('a searching enemy that sees the player chases again', () => {
    const state = arena(open, {
      player: { x: 5, y: 1 },
      enemies: [{ kind: 'robot', position: { x: 2, y: 1 }, aiState: 'search', lastSeen: { x: 9, y: 1 }, searchTurnsLeft: 2 }],
    });
    const plan = planEnemyAction(state, enemyById(state, 1));
    expect(plan.aiState).toBe('chase');
    expect(plan.lastSeen).toEqual({ x: 5, y: 1 });
    expect(plan.searchTurnsLeft).toBe(0);
  });

  it('a searching enemy that still sees nothing keeps searching', () => {
    const state = arena(open, {
      player: { x: 30, y: 1 },
      enemies: [{ kind: 'robot', position: { x: 2, y: 1 }, aiState: 'search', lastSeen: { x: 9, y: 1 }, searchTurnsLeft: 3 }],
    });
    const plan = planEnemyAction(state, enemyById(state, 1));
    expect(plan.aiState).toBe('search');
    expect(plan.searchTurnsLeft).toBe(3);
  });

  it('a non-idle enemy with nothing remembered (should not exist) goes idle instead of crashing', () => {
    const state = arena(open, { player: { x: 30, y: 1 }, enemies: [{ kind: 'robot', position: { x: 2, y: 1 } }] });
    const broken = { ...state, enemies: [{ ...state.enemies[0]!, aiState: 'chase' as const, lastSeen: null }] };
    expect(planEnemyAction(broken, broken.enemies[0]!).aiState).toBe('idle');
  });
});

describe('badly hurt player: every non-idle enemy keeps chasing instead of searching', () => {
  // For each kind the player is out of its senses (far away in a long corridor).
  // The only difference between the two states is the player's hp: 11 (not low) vs 10 (low), maxHp 30.
  const KINDS: EnemyKind[] = ['drone', 'robot', 'mutant', 'hunter'];

  function scenario(kind: EnemyKind, hp: number) {
    const rows = corridor(60);
    return arena(rows, {
      player: { x: 58, y: 1 },
      hp,
      enemies: [{ kind, position: { x: 2, y: 1 }, aiState: 'chase', lastSeen: { x: 10, y: 1 } }],
    });
  }

  it.each(KINDS)('%s: hp 11 → searching, hp 10 → still chasing with the same remembered spot', (kind) => {
    const healthy = scenario(kind, 11);
    const hurt = scenario(kind, 10);
    expect(planEnemyAction(healthy, enemyById(healthy, 1)).aiState).toBe('search');
    const plan = planEnemyAction(hurt, enemyById(hurt, 1));
    expect(plan.aiState).toBe('chase');
    expect(plan.lastSeen).toEqual({ x: 10, y: 1 });
    expect(plan.searchTurnsLeft).toBe(0);
  });

  it.each(KINDS)('%s: a searching enemy goes back to chasing when the player is badly hurt', (kind) => {
    const rows = corridor(60);
    const state = arena(rows, {
      player: { x: 58, y: 1 },
      hp: 10,
      enemies: [{ kind, position: { x: 2, y: 1 }, aiState: 'search', lastSeen: { x: 10, y: 1 }, searchTurnsLeft: 2 }],
    });
    const plan = planEnemyAction(state, enemyById(state, 1));
    expect(plan.aiState).toBe('chase');
    expect(plan.lastSeen).toEqual({ x: 10, y: 1 });
    expect(plan.searchTurnsLeft).toBe(0);
  });

  it.each(KINDS)('%s: an idle enemy is not woken up by the player being hurt', (kind) => {
    const state = arena(corridor(60), { player: { x: 58, y: 1 }, hp: 5, enemies: [{ kind, position: { x: 2, y: 1 } }] });
    expect(planEnemyAction(state, enemyById(state, 1)).aiState).toBe('idle');
  });
});
