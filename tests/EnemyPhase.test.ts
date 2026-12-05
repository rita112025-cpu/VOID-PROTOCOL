import { describe, expect, it } from 'vitest';
import { runEnemyPhase } from '../src/combat/CombatEngine';
import { applyAction } from '../src/core/GameEngine';
import type { GameState } from '../src/core/GameState';
import { SEARCH_TURNS } from '../src/data/enemies';
import { validateGameState } from '../src/systems/SaveSchema';
import { createSaveSystem, type StorageLike } from '../src/systems/SaveSystem';
import { arena, corridor, enemyById } from './helpers/arena';

const phase = (state: GameState): GameState => applyAction(state, { type: 'endTurn' });

/** Every state the engine returns must be one the save system can write and read back. */
function expectSavable(state: GameState, label = ''): void {
  expect(validateGameState(JSON.parse(JSON.stringify(state))), label).toBeNull();
}

describe('an enemy attacks', () => {
  it('a Robot next to the player hits for attack − defense, and the turn moves on', () => {
    const state = arena(corridor(6), { player: { x: 2, y: 1 }, enemies: [{ kind: 'robot', position: { x: 3, y: 1 } }] });
    const next = phase(state);
    expect(next.player.stats.hp).toBe(30 - 4);
    expect(next.turn).toBe(state.turn + 1);
    expect(next.player.movesLeft).toBe(next.player.stats.movement);
    expect(next.status).toBe('playing');
    expect(enemyById(next, 1).position).toEqual({ x: 3, y: 1 });
    const messages = next.log.map((e) => e.message);
    expect(messages).toContain('Combat Robot 發現了你！');
    expect(messages.at(-1)).toBe('Combat Robot 攻擊你，造成 4 點傷害（HP 26/30）。');
    expectSavable(next);
  });

  it('a Robot attacks every phase (no cooldown)', () => {
    let state = arena(corridor(6), { player: { x: 2, y: 1 }, enemies: [{ kind: 'robot', position: { x: 3, y: 1 } }] });
    const hp: number[] = [];
    for (let i = 0; i < 3; i++) {
      state = phase(state);
      hp.push(state.player.stats.hp);
    }
    expect(hp).toEqual([26, 22, 18]);
  });

  it('a Drone shoots, skips one phase, then shoots again, without moving while the player is in range', () => {
    let state = arena(corridor(8), { player: { x: 1, y: 1 }, enemies: [{ kind: 'drone', position: { x: 4, y: 1 } }] });
    const seen: Array<{ hp: number; x: number; cooldownLeft: number }> = [];
    for (let i = 0; i < 3; i++) {
      state = phase(state);
      seen.push({ hp: state.player.stats.hp, x: enemyById(state, 1).position.x, cooldownLeft: enemyById(state, 1).cooldownLeft });
    }
    expect(seen).toEqual([
      { hp: 27, x: 4, cooldownLeft: 1 },
      { hp: 27, x: 4, cooldownLeft: 0 },
      { hp: 24, x: 4, cooldownLeft: 1 },
    ]);
  });

  it('an enemy that cannot attack yet but already has the player in range stays where it is', () => {
    const state = arena(corridor(8), {
      player: { x: 1, y: 1 },
      enemies: [{ kind: 'drone', position: { x: 4, y: 1 }, aiState: 'chase', lastSeen: { x: 1, y: 1 }, cooldownLeft: 1 }],
    });
    const next = phase(state);
    expect(enemyById(next, 1).position).toEqual({ x: 4, y: 1 });
    expect(next.player.stats.hp).toBe(30);
    expect(enemyById(next, 1).cooldownLeft).toBe(0);
  });

  it('a Robot walks up to the player and attacks in the same phase', () => {
    const state = arena(corridor(8), { player: { x: 4, y: 1 }, enemies: [{ kind: 'robot', position: { x: 1, y: 1 } }] });
    const next = phase(state);
    expect(enemyById(next, 1).position).toEqual({ x: 3, y: 1 });
    expect(next.player.stats.hp).toBe(26);
  });

  it('a Robot stops as soon as it is next to the player instead of using all its speed', () => {
    const state = arena(corridor(8), { player: { x: 3, y: 1 }, enemies: [{ kind: 'robot', position: { x: 1, y: 1 } }] });
    expect(enemyById(phase(state), 1).position).toEqual({ x: 2, y: 1 });
  });

  it('a Drone 5 tiles away walks only 1 tile, to distance 4, and shoots from there', () => {
    const state = arena(corridor(10), { player: { x: 1, y: 1 }, enemies: [{ kind: 'drone', position: { x: 6, y: 1 } }] });
    const next = phase(state);
    expect(enemyById(next, 1).position).toEqual({ x: 5, y: 1 });
    expect(next.player.stats.hp).toBe(27);
  });

  it('a Drone out of range with a clear view only walks as far as its speed allows (2 tiles)', () => {
    // The player is 7 tiles away: the Drone sees them (sense range 7) but needs distance 4 to shoot.
    const state = arena(corridor(12), { player: { x: 1, y: 1 }, enemies: [{ kind: 'drone', position: { x: 8, y: 1 } }] });
    const next = phase(state);
    expect(enemyById(next, 1).position).toEqual({ x: 6, y: 1 });
    expect(next.player.stats.hp).toBe(30);
  });

  it('a Drone whose straight-line distance is in range but whose view is blocked keeps walking until it can see', () => {
    // A ring round a pillar: from (1,1) the player at (3,3) is 4 away, but the pillar at (2,2) hides them.
    const ring = ['#####', '#...#', '#.#.#', '#...#', '#####'];
    const state = arena(ring, {
      player: { x: 3, y: 3 },
      enemies: [{ kind: 'drone', position: { x: 1, y: 1 }, aiState: 'search', lastSeen: { x: 3, y: 3 }, searchTurnsLeft: 3 }],
    });
    const next = phase(state);
    expect(enemyById(next, 1).position).not.toEqual({ x: 1, y: 1 });
    expect(next.player.stats.hp).toBe(27); // it shot as soon as a tile gave it a clear line
  });

  it('speed limits the walk: Mutant 5, Robot 3, Drone 2, Hunter 3', () => {
    const cases = [
      { kind: 'mutant', player: 9, expected: 6 }, // 8 away, sees, 5 tiles of speed
      { kind: 'robot', player: 7, expected: 4 }, // 6 away
      { kind: 'drone', player: 8, expected: 3 }, // 7 away, needs 4 to shoot, speed 2 only
      { kind: 'hunter', player: 14, expected: 4 }, // 13 away, walks 3
    ] as const;
    for (const { kind, player, expected } of cases) {
      const state = arena(corridor(30), { player: { x: player, y: 1 }, enemies: [{ kind, position: { x: 1, y: 1 } }] });
      expect(enemyById(phase(state), 1).position.x, kind).toBe(expected);
    }
  });
});

describe('the diagonal gap between two walls', () => {
  it('a Drone diagonally next to the player cannot shoot when both side tiles are walls (and cannot reach them either)', () => {
    const state = arena(['####', '#.##', '##.#', '####'], {
      player: { x: 2, y: 2 },
      enemies: [{ kind: 'drone', position: { x: 1, y: 1 }, aiState: 'search', lastSeen: { x: 2, y: 2 }, searchTurnsLeft: 3 }],
    });
    const next = phase(state);
    expect(next.player.stats.hp).toBe(30);
    expect(enemyById(next, 1).position).toEqual({ x: 1, y: 1 });
    expectSavable(next);
  });

  it('with only one side tile a wall the same Drone shoots', () => {
    const state = arena(['####', '#.##', '#..#', '####'], { player: { x: 2, y: 2 }, enemies: [{ kind: 'drone', position: { x: 1, y: 1 } }] });
    expect(phase(state).player.stats.hp).toBe(27);
  });
});

describe('the player goes down', () => {
  const twoRobots = (hp: number) =>
    arena(corridor(12), {
      player: { x: 5, y: 1 },
      hp,
      enemies: [
        { kind: 'robot', position: { x: 4, y: 1 } },
        { kind: 'robot', position: { x: 9, y: 1 }, aiState: 'chase', lastSeen: { x: 5, y: 1 } },
      ],
    });

  it('hp reaching 0 ends the game on the same turn, and the logs say so', () => {
    const state = twoRobots(4);
    const next = phase(state);
    expect(next.player.stats.hp).toBe(0);
    expect(next.status).toBe('lost');
    expect(next.turn).toBe(state.turn);
    expect(next.log.at(-1)!.message).toBe('你被擊倒了……');
    expect(next.log.at(-2)!.message).toContain('Combat Robot 攻擊你，造成 4 點傷害（HP 0/30）');
    expectSavable(next);
  });

  it('enemies after the one who struck the last blow do not act', () => {
    const state = twoRobots(4);
    const next = phase(state);
    expect(enemyById(next, 2)).toEqual(enemyById(state, 2));
  });

  it('survives with 1 hp when the hits leave something, and the later enemy did act', () => {
    // Both Robots strike (4 each): 9 → 5 → 1. The second one walks up first, so it really acted.
    const next = phase(twoRobots(9));
    expect(next.player.stats.hp).toBe(1);
    expect(next.status).toBe('playing');
    expect(enemyById(next, 2).position).toEqual({ x: 6, y: 1 });
    expectSavable(next);
  });

  it('a finished game ignores everything afterwards', () => {
    const lost = phase(twoRobots(4));
    expect(applyAction(lost, { type: 'endTurn' })).toBe(lost);
    expect(applyAction(lost, { type: 'move', direction: 'left' })).toBe(lost);
    expect(applyAction(lost, { type: 'attack', targetId: 1 })).toBe(lost);
  });

  it('the final state can be autosaved and loaded back', () => {
    const lost = phase(twoRobots(4));
    const data = new Map<string, string>();
    const storage: StorageLike = { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) };
    const saves = createSaveSystem({ storage, now: () => 1 });
    expect(saves.save('auto', lost)).toEqual({ ok: true, backupKey: null });
    const loaded = saves.load('auto');
    expect(loaded.kind === 'ok' && loaded.state).toEqual(lost);
  });
});

describe('order of action matters: the player health an enemy sees is the one at its turn', () => {
  // A Robot (the attacker) stands next to the player; a Mutant (the watcher) chases from far away.
  // hp 11 is not "low"; one Robot hit (4) makes it 7, which is.
  const build = (attackerId: number, watcherId: number) =>
    arena(corridor(40), {
      player: { x: 2, y: 1 },
      hp: 11,
      enemies: [
        { kind: 'robot', id: attackerId, position: { x: 3, y: 1 } },
        { kind: 'mutant', id: watcherId, position: { x: 30, y: 1 }, aiState: 'chase', lastSeen: { x: 20, y: 1 } },
      ].sort((a, b) => a.id - b.id) as never,
    });

  it('when the attacker acts first, the watcher finds the player badly hurt and keeps chasing', () => {
    const next = phase(build(1, 2));
    expect(next.player.stats.hp).toBe(7);
    expect(enemyById(next, 2).aiState).toBe('chase');
  });

  it('with the ids swapped the watcher acts first, finds the player healthy, and starts searching', () => {
    const next = phase(build(2, 1));
    expect(next.player.stats.hp).toBe(7);
    expect(enemyById(next, 1).aiState).toBe('search');
  });
});

describe('the search countdown', () => {
  const player = { x: 30, y: 1 }; // far away: never seen

  it('close by: the enemy arrives in the phase it starts searching, and counts 3→2→1→0 over the next three phases', () => {
    let state = arena(corridor(30), {
      player,
      enemies: [{ kind: 'robot', position: { x: 2, y: 1 }, aiState: 'chase', lastSeen: { x: 3, y: 1 } }],
    });
    const seen: Array<[string, number, number]> = [];
    for (let i = 0; i < 4; i++) {
      state = phase(state);
      const e = enemyById(state, 1);
      seen.push([e.aiState, e.searchTurnsLeft, e.position.x]);
      expectSavable(state, `phase ${i + 1}`);
    }
    expect(seen).toEqual([
      ['search', SEARCH_TURNS, 3],
      ['search', 2, 3],
      ['search', 1, 3],
      ['idle', 0, 3],
    ]);
    expect(enemyById(state, 1).lastSeen).toBeNull();
  });

  it('far away: no countdown while walking, then 3→2→1→0 once it stands on the spot', () => {
    let state = arena(corridor(30), {
      player,
      enemies: [{ kind: 'robot', position: { x: 2, y: 1 }, aiState: 'chase', lastSeen: { x: 12, y: 1 } }],
    });
    const seen: Array<[string, number, number]> = [];
    for (let i = 0; i < 7; i++) {
      state = phase(state);
      const e = enemyById(state, 1);
      seen.push([e.aiState, e.searchTurnsLeft, e.position.x]);
    }
    expect(seen).toEqual([
      ['search', 3, 5], // 3 tiles per phase, still walking
      ['search', 3, 8],
      ['search', 3, 11],
      ['search', 3, 12], // arrives: the count has not started
      ['search', 2, 12],
      ['search', 1, 12],
      ['idle', 0, 12],
    ]);
  });

  it('seeing the player again during the search chases them and resets the count', () => {
    let state = arena(corridor(30), {
      player,
      enemies: [{ kind: 'robot', position: { x: 2, y: 1 }, aiState: 'chase', lastSeen: { x: 12, y: 1 } }],
    });
    state = phase(state);
    expect(enemyById(state, 1).aiState).toBe('search');
    // The player steps into view.
    state = { ...state, player: { ...state.player, position: { x: 9, y: 1 } } };
    state = phase(state);
    const e = enemyById(state, 1);
    expect(e.aiState).toBe('chase');
    expect(e.searchTurnsLeft).toBe(0);
    expect(e.lastSeen).toEqual({ x: 9, y: 1 });
  });

  it('a spot nobody can stand on (the exit): next to it counts as arrived, and the enemy never steps onto it', () => {
    const rows = ['####################', '#.........E........#', '####################'];
    let state = arena(rows, {
      player: { x: 18, y: 1 },
      enemies: [{ kind: 'robot', position: { x: 2, y: 1 }, aiState: 'chase', lastSeen: { x: 10, y: 1 } }],
    });
    const seen: Array<[string, number, number]> = [];
    for (let i = 0; i < 6; i++) {
      state = phase(state);
      const e = enemyById(state, 1);
      seen.push([e.aiState, e.searchTurnsLeft, e.position.x]);
      expect(e.position.x, `phase ${i + 1}`).toBeLessThan(10);
    }
    expect(seen).toEqual([
      ['search', 3, 5],
      ['search', 3, 8],
      ['search', 3, 9], // next to the exit: arrived
      ['search', 2, 9],
      ['search', 1, 9],
      ['idle', 0, 9],
    ]);
  });

  it('two enemies searching the same spot: the one standing there goes idle, the other counts down next to it and also gives up', () => {
    let state = arena(corridor(30), {
      player,
      enemies: [
        { kind: 'robot', position: { x: 3, y: 1 }, aiState: 'search', lastSeen: { x: 5, y: 1 }, searchTurnsLeft: 3 },
        { kind: 'robot', position: { x: 8, y: 1 }, aiState: 'search', lastSeen: { x: 5, y: 1 }, searchTurnsLeft: 3 },
      ],
    });
    for (let i = 0; i < 4; i++) state = phase(state);
    const first = enemyById(state, 1);
    const second = enemyById(state, 2);
    expect(first.aiState).toBe('idle');
    expect(first.position).toEqual({ x: 5, y: 1 });
    expect(second.aiState).toBe('idle');
    expect(second.position).toEqual({ x: 6, y: 1 });
    expectSavable(state);
  });

  it('walks to the spot where the player stands out of sight, and hits them from the neighbouring tile', () => {
    // A ring round a pillar hides the player at (3,3) from (1,1); the Robot goes round and strikes.
    const ring = ['#####', '#...#', '#.#.#', '#...#', '#####'];
    const state = arena(ring, {
      player: { x: 3, y: 3 },
      enemies: [{ kind: 'robot', position: { x: 1, y: 1 }, aiState: 'search', lastSeen: { x: 3, y: 3 }, searchTurnsLeft: 3 }],
    });
    const next = phase(state);
    expect(enemyById(next, 1).position).toEqual({ x: 2, y: 3 });
    expect(next.player.stats.hp).toBe(26);
    expect(enemyById(next, 1).aiState).toBe('chase');
  });
});

describe('a badly hurt player (hp ≤ 35%): enemies keep chasing and wait at the last known spot', () => {
  const player = { x: 30, y: 1 };

  it('an enemy that reached the spot waits there for many phases, staying "chase" with an untouched count', () => {
    let state = arena(corridor(30), {
      player,
      hp: 10,
      enemies: [{ kind: 'robot', position: { x: 2, y: 1 }, aiState: 'chase', lastSeen: { x: 2, y: 1 } }],
    });
    for (let i = 0; i < 6; i++) {
      state = phase(state);
      const e = enemyById(state, 1);
      expect([e.aiState, e.searchTurnsLeft, e.position.x, e.lastSeen]).toEqual(['chase', 0, 2, { x: 2, y: 1 }]);
    }
    expect(state.turn).toBe(7);
  });

  it('once the player is no longer badly hurt, the waiting enemy starts searching and gives up after three more phases', () => {
    let state = arena(corridor(30), {
      player,
      hp: 10,
      enemies: [{ kind: 'robot', position: { x: 2, y: 1 }, aiState: 'chase', lastSeen: { x: 2, y: 1 } }],
    });
    for (let i = 0; i < 3; i++) state = phase(state);
    state = { ...state, player: { ...state.player, stats: { ...state.player.stats, hp: 11 } } };
    const seen: Array<[string, number]> = [];
    for (let i = 0; i < 4; i++) {
      state = phase(state);
      seen.push([enemyById(state, 1).aiState, enemyById(state, 1).searchTurnsLeft]);
      expectSavable(state);
    }
    expect(seen).toEqual([
      ['search', 3],
      ['search', 2],
      ['search', 1],
      ['idle', 0],
    ]);
  });

  it.each([1, 5, 20])('%i waiting enemies never stall the phase: the turn still advances', (count) => {
    const room = ['#'.repeat(32), ...Array.from({ length: 5 }, () => `#${'.'.repeat(30)}#`), '#'.repeat(32)];
    const enemies = Array.from({ length: count }, (_, i) => ({
      kind: 'robot' as const,
      position: { x: 2 + (i % 20), y: 1 + Math.floor(i / 20) * 2 },
      aiState: 'chase' as const,
      lastSeen: { x: 2 + (i % 20), y: 1 + Math.floor(i / 20) * 2 },
    }));
    const state = arena(room, { player: { x: 30, y: 5 }, hp: 10, enemies });
    const next = phase(state);
    expect(next.turn).toBe(state.turn + 1);
    next.enemies.forEach((e, i) => expect(e.position).toEqual(state.enemies[i]!.position));
    expectSavable(next);
  });
});

describe('enemies that block each other', () => {
  const player = { x: 30, y: 1 };

  it('an enemy behind another in a one-tile corridor waits behind it, then carries on once the way is clear', () => {
    let state = arena(corridor(30), {
      player,
      enemies: [
        { kind: 'robot', position: { x: 5, y: 1 } }, // idle: it never moves, and it blocks the corridor
        { kind: 'robot', position: { x: 1, y: 1 }, aiState: 'search', lastSeen: { x: 12, y: 1 }, searchTurnsLeft: 3 },
      ],
    });
    state = phase(state);
    expect(enemyById(state, 2).position).toEqual({ x: 4, y: 1 }); // stopped right behind the blocker
    state = phase(state);
    expect(enemyById(state, 2).position).toEqual({ x: 4, y: 1 }); // still waiting
    // The blocker is defeated (removed): the next phase the other one gets through.
    state = { ...state, enemies: state.enemies.filter((e) => e.id !== 1) };
    state = phase(state);
    expect(enemyById(state, 2).position).toEqual({ x: 7, y: 1 });
  });

  it('two enemies heading for the same tile: the lower id gets it, the other stops short', () => {
    const rows = ['#####', '#...#', '##.##', '#...#', '#####'];
    const build = (lowId: 'left' | 'right') =>
      arena(rows, {
        player: { x: 2, y: 3 },
        enemies: [
          { kind: 'robot', id: lowId === 'left' ? 1 : 2, position: { x: 1, y: 1 } },
          { kind: 'robot', id: lowId === 'left' ? 2 : 1, position: { x: 3, y: 1 } },
        ].sort((a, b) => a.id - b.id) as never,
      });
    const leftFirst = phase(build('left'));
    const left = leftFirst.enemies.find((e) => e.position.x === 2 && e.position.y === 2);
    expect(left?.id).toBe(1);
    const rightFirst = phase(build('right'));
    const winner = rightFirst.enemies.find((e) => e.position.x === 2 && e.position.y === 2);
    expect(winner?.id).toBe(1);
    for (const state of [leftFirst, rightFirst]) {
      const spots = state.enemies.map((e) => `${e.position.x},${e.position.y}`);
      expect(new Set(spots).size).toBe(spots.length);
    }
  });

  it('an enemy that cannot reach the player at all stays put, without error', () => {
    const state = arena(['#####', '#...#', '#####', '#...#', '#####'], {
      player: { x: 2, y: 3 },
      enemies: [{ kind: 'robot', position: { x: 1, y: 1 }, aiState: 'chase', lastSeen: { x: 2, y: 3 } }],
    });
    const next = phase(state);
    expect(enemyById(next, 1).position).toEqual({ x: 1, y: 1 });
    expect(next.turn).toBe(state.turn + 1);
  });
});

describe('the enemy phase as a whole', () => {
  it('returns the very same state when there are no enemies, so a game without enemies plays as before', () => {
    const state = arena(corridor(5), { player: { x: 2, y: 1 }, enemies: [] });
    expect(runEnemyPhase(state)).toBe(state);
  });

  it('does not touch the random number generator', () => {
    const state = arena(corridor(10), {
      player: { x: 3, y: 1 },
      enemies: [
        { kind: 'robot', position: { x: 6, y: 1 } },
        { kind: 'drone', position: { x: 9, y: 1 } },
      ],
    });
    const next = phase(phase(state));
    expect(next.rngState).toBe(state.rngState);
  });

  it('never mutates the state it is given', () => {
    const state = arena(corridor(10), {
      player: { x: 3, y: 1 },
      enemies: [
        { kind: 'robot', position: { x: 6, y: 1 } },
        { kind: 'hunter', position: { x: 9, y: 1 } },
      ],
    });
    const snapshot = structuredClone(state);
    runEnemyPhase(state);
    phase(state);
    expect(state).toEqual(snapshot);
  });

  it('is deterministic: the same state always gives the same result', () => {
    const state = arena(corridor(12), {
      player: { x: 3, y: 1 },
      enemies: [
        { kind: 'mutant', position: { x: 9, y: 1 } },
        { kind: 'robot', position: { x: 11, y: 1 } },
      ],
    });
    expect(phase(state)).toEqual(phase(state));
  });
});
