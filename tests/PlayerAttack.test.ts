import { describe, expect, it } from 'vitest';
import { PLAYER_ATTACK_RANGE } from '../src/combat/CombatEngine';
import { applyAction, type GameAction } from '../src/core/GameEngine';
import type { GameState } from '../src/core/GameState';
import { DIRECTIONS, step, type Direction } from '../src/core/geometry';
import { hasGameplayChange } from '../src/core/stateChange';
import { MAX_LEVEL, XP_TO_NEXT } from '../src/data/balance';
import { ENEMY_DEFS, enemyDef } from '../src/data/enemies';
import { createEnemy, type Enemy } from '../src/entities/Enemy';
import { ATTACKS_PER_TURN } from '../src/entities/Player';
import { validateGameState } from '../src/systems/SaveSchema';
import { createSaveSystem, type StorageLike } from '../src/systems/SaveSystem';
import { isPassable } from '../src/world/GameMap';
import { stateWithEnemies } from './helpers/enemyStates';

const attack = (id: number): GameAction => ({ type: 'attack', targetId: id });

/** Every state the engine hands back must be one the save system can write and read again. */
function expectSavable(state: GameState): void {
  expect(validateGameState(JSON.parse(JSON.stringify(state)))).toBeNull();
}

function memoryStorage(): StorageLike {
  const data = new Map<string, string>();
  return { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) };
}

/** First open direction around the player, plus the tile one step that way. */
function openNeighbour(state: GameState): { direction: Direction; tile: { x: number; y: number } } {
  const direction = DIRECTIONS.find((d) => isPassable(state.map, step(state.player.position, d)));
  if (!direction) throw new Error('player is boxed in');
  return { direction, tile: step(state.player.position, direction) };
}

/**
 * Three enemies (ids 1, 2, 3; drone, robot, mutant) far from the player, except
 * `adjacent` (an index), which is moved next to the player.
 */
function arena(seed: string, adjacent: number | null): GameState {
  const base = stateWithEnemies(seed, 3);
  if (adjacent === null) return base;
  const { tile } = openNeighbour(base);
  return { ...base, enemies: base.enemies.map((e, i) => (i === adjacent ? { ...e, position: tile } : e)) };
}

const withPlayer = (state: GameState, patch: Partial<GameState['player']>): GameState => ({ ...state, player: { ...state.player, ...patch } });
const withEnemy = (state: GameState, id: number, patch: Partial<Enemy>): GameState => ({
  ...state,
  enemies: state.enemies.map((e) => (e.id === id ? { ...e, ...patch } : e)),
});

/** The state with only its log set aside: a refused action must leave everything else identical. */
const withoutLog = (state: GameState): GameState => ({ ...state, log: [] });

describe('player attack: a valid hit', () => {
  it('deals attack − defense, spends the attack and logs it', () => {
    const state = arena('hit', 1); // enemy 2 is a robot: defense 2 → 5 − 2 = 3
    const robot = ENEMY_DEFS.robot;
    const next = applyAction(state, attack(2));

    const hit = next.enemies.find((e) => e.id === 2)!;
    expect(hit.hp).toBe(robot.hp - 3);
    expect(next.player.attacksLeft).toBe(ATTACKS_PER_TURN - 1);
    expect(next.log.at(-1)!.message).toContain('Combat Robot');
    expect(next.log.at(-1)!.message).toContain('3 點傷害');
    expect(next.enemies).toHaveLength(3);
    expectSavable(next);
  });

  it('alerts a surviving target: chasing, remembering where the player stands, no search countdown', () => {
    const state = withEnemy(arena('alert', 1), 2, { aiState: 'search', lastSeen: { x: 0, y: 0 }, searchTurnsLeft: 2 });
    const next = applyAction(state, attack(2));
    const hit = next.enemies.find((e) => e.id === 2)!;
    expect(hit.aiState).toBe('chase');
    expect(hit.lastSeen).toEqual(state.player.position);
    expect(hit.searchTurnsLeft).toBe(0);
    expectSavable(next);
  });

  it('leaves the other enemies and the cooldown of the target untouched', () => {
    const state = withEnemy(arena('others', 0), 1, { cooldownLeft: 1 }); // enemy 1 is a drone
    const next = applyAction(state, attack(1));
    expect(next.enemies.find((e) => e.id === 1)!.cooldownLeft).toBe(1);
    expect(next.enemies.filter((e) => e.id !== 1)).toEqual(state.enemies.filter((e) => e.id !== 1));
  });

  it('uses no randomness and does not touch the map, turn or movement', () => {
    const state = arena('pure', 1);
    const next = applyAction(state, attack(2));
    expect(next.rngState).toBe(state.rngState);
    expect(next.turn).toBe(state.turn);
    expect(next.map).toBe(state.map);
    expect(next.player.movesLeft).toBe(state.player.movesLeft);
    expect(next.player.position).toEqual(state.player.position);
  });

  it('never mutates the state it is given', () => {
    const state = arena('immutable', 1);
    const snapshot = structuredClone(state);
    applyAction(state, attack(2));
    applyAction(state, attack(99));
    expect(state).toEqual(snapshot);
  });

  it('counts as a real change for autosave', () => {
    const state = arena('change', 1);
    expect(hasGameplayChange(state, applyAction(state, attack(2)))).toBe(true);
  });

  it('works in either order with moving: walk then hit, or hit then walk', () => {
    const state = arena('order', 1);
    const { direction } = openNeighbourAway(state);
    const hitThenWalk = applyAction(applyAction(state, attack(2)), { type: 'move', direction });
    expect(hitThenWalk.player.attacksLeft).toBe(0);
    expect(hitThenWalk.player.movesLeft).toBe(state.player.movesLeft - 1);

    const walkThenHit = applyAction(applyAction(state, { type: 'move', direction }), attack(2));
    // After stepping away the target may no longer be adjacent: that must be refused, not crash.
    expect(walkThenHit.player.movesLeft).toBe(state.player.movesLeft - 1);
    expectSavable(hitThenWalk);
    expectSavable(walkThenHit);
  });

  it('allows one attack per turn, and restores it when the turn ends', () => {
    const state = arena('once', 1);
    const first = applyAction(state, attack(2));
    const second = applyAction(first, attack(2));
    expect(second.enemies.find((e) => e.id === 2)!.hp).toBe(first.enemies.find((e) => e.id === 2)!.hp);

    const nextTurn = applyAction(first, { type: 'endTurn' });
    const third = applyAction(nextTurn, attack(2));
    expect(third.enemies.find((e) => e.id === 2)!.hp).toBeLessThan(nextTurn.enemies.find((e) => e.id === 2)!.hp);
  });
});

/** A direction that leads away from the arena's adjacent enemy tile, if one is free. */
function openNeighbourAway(state: GameState): { direction: Direction } {
  const occupied = state.enemies.map((e) => `${e.position.x},${e.position.y}`);
  const direction = DIRECTIONS.find((d) => {
    const t = step(state.player.position, d);
    return isPassable(state.map, t) && !occupied.includes(`${t.x},${t.y}`);
  });
  if (!direction) throw new Error('no free direction');
  return { direction };
}

describe('player attack: a kill', () => {
  /** Enemy 2 (the middle one) is next to the player with 1 hp left. */
  const dying = () => withEnemy(arena('kill', 1), 2, { hp: 1 });
  /**
   * Phase 3 step 6b: if a kill brought a level-up, the skill offer must be answered before anything else
   * (the first offered skill is taken). With no offer the state is returned as it is.
   */
  const resolveOffer = (state: GameState): GameState =>
    state.player.skillOffer === null ? state : applyAction(state, { type: 'chooseSkill', skill: state.player.skillOffer[0]! });

  it('removes the target, frees its tile and keeps the remaining ids ascending', () => {
    const state = dying();
    const next = applyAction(state, attack(2));
    expect(next.enemies.map((e) => e.id)).toEqual([1, 3]);
    expect(next.nextEnemyId).toBe(state.nextEnemyId);
    expect(next.log.at(-1)!.message).toContain('擊敗');
    expectSavable(next);
  });

  it('frees the tile: the player can walk onto it afterwards', () => {
    const state = dying();
    const tile = state.enemies.find((e) => e.id === 2)!.position;
    const direction = DIRECTIONS.find((d) => {
      const t = step(state.player.position, d);
      return t.x === tile.x && t.y === tile.y;
    })!;
    // Requirement change (Phase 3 step 6b): the first level-up threshold is now 8, so killing this Robot (8
    // experience) levels up and puts a skill offer on the table; it is answered first. Assertion unchanged.
    // Was: const killed = applyAction(state, attack(2));
    const killed = resolveOffer(applyAction(state, attack(2)));
    const moved = applyAction(killed, { type: 'move', direction });
    expect(moved.player.position).toEqual(tile);
  });

  // Requirement change (Phase 3 step 5, docs/PHASE3_PLAN.md section 16 item 1): Phase 2 said a kill grants no
  // experience; Phase 3 grants the enemy's xpReward. Was: 'grants no experience and no level (Phase 2)' with
  // experience and level both expected to stay as before the kill.
  // Requirement change (Phase 3 step 6b): the thresholds were retuned, so "the threshold is not reached" no longer
  // holds for this kill. The expected level and experience now follow XP_TO_NEXT: crossing a threshold levels up
  // and keeps the rest, otherwise the level stays. Was (step 5): experience + reward, level unchanged.
  it('grants the enemy xp reward and levels up exactly when it crosses the threshold (Phase 3)', () => {
    const state = dying();
    const next = applyAction(state, attack(2));
    // Phase 4: enemyDef covers the special kinds too (same rows for the ordinary ones); type-only change.
    const reward = enemyDef(state.enemies.find((e) => e.id === 2)!.kind).xpReward;
    let level = state.player.stats.level;
    let experience = state.player.stats.experience + reward;
    while (level < MAX_LEVEL && experience >= XP_TO_NEXT[level - 1]!) {
      experience -= XP_TO_NEXT[level - 1]!;
      level += 1;
    }
    expect(next.player.stats.experience).toBe(experience);
    expect(next.player.stats.level).toBe(level);
  });

  it('a defeated enemy can no longer be targeted', () => {
    // Requirement change (Phase 3 step 6b): as above, the kill may now bring a skill offer, answered first;
    // both paths below start from the same resolved state. Assertions unchanged.
    // Was: const killed = applyAction(dying(), attack(2));
    const killed = resolveOffer(applyAction(dying(), attack(2)));
    const again = applyAction(applyAction(killed, { type: 'endTurn' }), attack(2));
    expect(withoutLog(again)).toEqual(withoutLog(applyAction(killed, { type: 'endTurn' })));
    expect(again.log.at(-1)!.message).toBe('目標不存在。');
  });

  it('killing the first or the last enemy also keeps the rest valid', () => {
    for (const index of [0, 2]) {
      const base = arena(`kill-${index}`, index);
      const state = withEnemy(base, index + 1, { hp: 1 });
      const next = applyAction(state, attack(index + 1));
      expect(next.enemies).toHaveLength(2);
      expectSavable(next);
    }
  });

  it('killing every enemy leaves an empty, valid list', () => {
    let state: GameState = stateWithEnemies('clear', 1);
    const { tile } = openNeighbour(state);
    state = { ...state, enemies: [{ ...state.enemies[0]!, position: tile, hp: 1 }] };
    const next = applyAction(state, attack(1));
    expect(next.enemies).toEqual([]);
    expect(next.nextEnemyId).toBe(state.nextEnemyId);
    expectSavable(next);
  });
});

describe('player attack: refused actions change nothing but the log', () => {
  const REFUSED: Array<[string, () => GameState, number, string]> = [
    ['no attack left', () => withPlayer(arena('r1', 1), { attacksLeft: 0 }), 2, '本回合攻擊次數已用完，請結束回合。'],
    ['target does not exist', () => arena('r2', 1), 99, '目標不存在。'],
    ['target id 0', () => arena('r3', 1), 0, '目標不存在。'],
    ['target out of reach (far away)', () => arena('r4', null), 1, '目標超出射程。'],
    ['target one tile too far', () => farEnemy(), 2, '目標超出射程。'],
  ];

  function farEnemy(): GameState {
    // Two tiles away in a straight line: Manhattan distance 2 > PLAYER_ATTACK_RANGE.
    const state = arena('r5', null);
    const start = state.player.position;
    const candidates = DIRECTIONS.map((d) => step(step(start, d), d)).filter((t) => isPassable(state.map, t));
    const tile = candidates[0];
    if (!tile) throw new Error('no tile two steps away');
    return { ...state, enemies: state.enemies.map((e) => (e.id === 2 ? { ...e, position: tile } : e)) };
  }

  it('the reach is exactly one tile', () => {
    expect(PLAYER_ATTACK_RANGE).toBe(1);
  });

  it.each(REFUSED)('%s', (_name, build, targetId, message) => {
    const state = build();
    const next = applyAction(state, attack(targetId));
    expect(next.log).toHaveLength(state.log.length + 1);
    expect(next.log.at(-1)!.message).toBe(message);
    expect(withoutLog(next)).toEqual(withoutLog(state));
    expect(hasGameplayChange(state, next)).toBe(false);
    expect(next.player.attacksLeft).toBe(state.player.attacksLeft);
    expectSavable(next);
  });

  it('is ignored entirely once the game is over (lost or won)', () => {
    for (const status of ['lost', 'won'] as const) {
      const state = { ...arena('over', 1), status };
      expect(applyAction(state, attack(2))).toBe(state);
    }
  });
});

describe('moving into an enemy', () => {
  it('is blocked like a wall: no movement spent, position unchanged, a hint is logged', () => {
    const state = arena('bump', 1);
    const tile = state.enemies.find((e) => e.id === 2)!.position;
    const direction = DIRECTIONS.find((d) => {
      const t = step(state.player.position, d);
      return t.x === tile.x && t.y === tile.y;
    })!;
    const next = applyAction(state, { type: 'move', direction });
    expect(next.player.position).toEqual(state.player.position);
    expect(next.player.movesLeft).toBe(state.player.movesLeft);
    expect(next.log.at(-1)!.message).toBe('前方有敵人。');
    expect(withoutLog(next)).toEqual(withoutLog(state));
    expect(hasGameplayChange(state, next)).toBe(false);
  });

  it('still walks freely onto empty tiles', () => {
    const state = arena('free', 1);
    const { direction } = openNeighbourAway(state);
    const next = applyAction(state, { type: 'move', direction });
    expect(next.player.position).toEqual(step(state.player.position, direction));
  });
});

describe('fractional attack stats stay saveable', () => {
  it('a player attack of 5.5 deals a whole number of damage, leaving whole-number hp', () => {
    const state = arena('fraction', 0);
    const fractional: GameState = { ...state, player: { ...state.player, stats: { ...state.player.stats, attack: 5.5 } } };
    const next = applyAction(fractional, attack(1)); // enemy 1 is a drone, defense 0 → floor(5.5) − 0 = 5
    const drone = next.enemies.find((e) => e.id === 1)!;
    expect(Number.isInteger(drone.hp)).toBe(true);
    expect(drone.hp).toBe(ENEMY_DEFS.drone.hp - 5);
    expect(validateGameState(JSON.parse(JSON.stringify(next)))).toBeNull();
  });

  it('that state survives save and load unchanged', () => {
    const state = arena('fraction-save', 0);
    const fractional: GameState = { ...state, player: { ...state.player, stats: { ...state.player.stats, attack: 5.5 } } };
    const next = applyAction(fractional, attack(1));
    const saves = createSaveSystem({ storage: memoryStorage(), now: () => 1 });
    expect(saves.save('manual', next)).toEqual({ ok: true, backupKey: null });
    const loaded = saves.load('manual');
    expect(loaded.kind).toBe('ok');
    expect(loaded.kind === 'ok' && loaded.state).toEqual(next);
  });
});

describe('every outcome of the new actions is a valid, savable state', () => {
  it('holds for a mixed script of moves, attacks and turn ends over several seeds', () => {
    for (let i = 1; i <= 20; i++) {
      let state = arena(`script-${i}`, i % 3);
      const actions: GameAction[] = [
        attack(1),
        attack(2),
        attack(3),
        { type: 'move', direction: 'up' },
        { type: 'move', direction: 'left' },
        { type: 'endTurn' },
        attack(1),
        attack(2),
        attack(3),
        { type: 'endTurn' },
      ];
      for (const action of actions) {
        state = applyAction(state, action);
        expectSavable(state);
      }
    }
  });
});

describe('a freshly created enemy list is untouched by creating enemies', () => {
  it('createEnemy ids and the helper arena agree (guards the test helper itself)', () => {
    const state = arena('helper', null);
    expect(state.enemies.map((e) => e.id)).toEqual([1, 2, 3]);
    expect(state.enemies.map((e) => e.kind)).toEqual(['drone', 'robot', 'mutant']);
    expect(state.nextEnemyId).toBe(4);
    expect(createEnemy('hunter', 4, { x: 1, y: 1 }).hp).toBe(ENEMY_DEFS.hunter.hp);
    expectSavable(state);
  });
});
