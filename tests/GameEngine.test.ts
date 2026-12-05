import { describe, expect, it } from 'vitest';
import { applyAction, createNewGame, runSeed } from '../src/core/GameEngine';
import { RandomGenerator } from '../src/core/RandomGenerator';
import { SPEC_SEEDS } from './fixtures/seeds';
import { DIRECTIONS, step, type Direction, type Position } from '../src/core/geometry';
import type { GameState } from '../src/core/GameState';
import { getRoom, getTile, isPassable, roomCenter } from '../src/world/GameMap';
import { findPath } from '../src/world/Pathfinding';

function directionTo(from: Position, to: Position): Direction {
  const dir = DIRECTIONS.find((d) => {
    const next = step(from, d);
    return next.x === to.x && next.y === to.y;
  });
  if (!dir) throw new Error('positions are not adjacent');
  return dir;
}

/** Walks the player along `path`, ending turns whenever movement runs out. */
function walk(state: GameState, path: Position[]): GameState {
  let s = state;
  for (const pos of path) {
    if (s.player.movesLeft === 0) s = applyAction(s, { type: 'endTurn' });
    s = applyAction(s, { type: 'move', direction: directionTo(s.player.position, pos) });
  }
  return s;
}

function pathToExit(state: GameState): Position[] {
  const exit = roomCenter(getRoom(state.map, state.map.exitRoomId));
  const path = findPath(state.map, state.player.position, exit);
  if (!path) throw new Error('exit unreachable');
  return path;
}

describe('GameEngine', () => {
  it('starts a new game in the start room with full stats', () => {
    const state = createNewGame('engine-start');
    expect(state.status).toBe('playing');
    expect(state.floor).toBe(1);
    expect(state.maxFloors).toBe(1);
    expect(state.rngState).toBe(new RandomGenerator(runSeed('engine-start')).getState());
    expect(state.turn).toBe(1);
    expect(state.player.position).toEqual(roomCenter(getRoom(state.map, state.map.startRoomId)));
    expect(state.player.stats.hp).toBe(state.player.stats.maxHp);
    expect(state.player.movesLeft).toBe(state.player.stats.movement);
  });

  it('is reproducible for the same seed', () => {
    expect(createNewGame('repeat')).toEqual(createNewGame('repeat'));
  });

  it('moves the player onto open floor and spends movement', () => {
    const state = createNewGame('engine-move');
    const dir = DIRECTIONS.find((d) => isPassable(state.map, step(state.player.position, d)))!;
    const next = applyAction(state, { type: 'move', direction: dir });
    expect(next.player.position).toEqual(step(state.player.position, dir));
    expect(next.player.movesLeft).toBe(state.player.movesLeft - 1);
  });

  it('never lets the player walk into a wall', () => {
    for (let i = 0; i < 20; i++) {
      let state = createNewGame(`wall-${i}`);
      // Walk in one direction far beyond the room size; the player must stop at the wall.
      for (const dir of DIRECTIONS) {
        for (let n = 0; n < 60; n++) {
          if (state.player.movesLeft === 0) state = applyAction(state, { type: 'endTurn' });
          const before = state.player.position;
          state = applyAction(state, { type: 'move', direction: dir });
          expect(getTile(state.map, state.player.position)).not.toBe('wall');
          if (!isPassable(state.map, step(before, dir))) {
            expect(state.player.position).toEqual(before);
          }
        }
      }
    }
  });

  it('does not spend movement when bumping into a wall', () => {
    // Walk left until the next tile is a wall, then bump into it.
    let s = createNewGame('bump');
    while (isPassable(s.map, step(s.player.position, 'left'))) {
      if (s.player.movesLeft === 0) s = applyAction(s, { type: 'endTurn' });
      s = applyAction(s, { type: 'move', direction: 'left' });
    }
    if (s.player.movesLeft === 0) s = applyAction(s, { type: 'endTurn' });
    const after = applyAction(s, { type: 'move', direction: 'left' });
    expect(after.player.movesLeft).toBe(s.player.movesLeft);
    expect(after.player.position).toEqual(s.player.position);
  });

  it('refuses to move once movement is used up, until the turn ends', () => {
    let state = createNewGame('moves');
    state = { ...state, player: { ...state.player, movesLeft: 0 } };
    const dir = DIRECTIONS.find((d) => isPassable(state.map, step(state.player.position, d)))!;
    const blocked = applyAction(state, { type: 'move', direction: dir });
    expect(blocked.player.position).toEqual(state.player.position);

    const nextTurn = applyAction(state, { type: 'endTurn' });
    expect(nextTurn.turn).toBe(state.turn + 1);
    expect(nextTurn.player.movesLeft).toBe(state.player.stats.movement);
  });

  it('keeps the exit locked while the floor boss is alive', () => {
    const state = createNewGame('locked');
    const atExit = walk(state, pathToExit(state));
    expect(getTile(atExit.map, atExit.player.position)).toBe('exit');
    expect(atExit.floor).toBe(1);
    expect(atExit.status).toBe('playing');
  });

  it('locks the exit while the boss lives and opens it after, for seeds 1..100', () => {
    for (const i of SPEC_SEEDS) {
      const state = createNewGame(i);
      const path = pathToExit(state);

      const locked = walk(state, path);
      expect(getTile(locked.map, locked.player.position), `seed ${i}`).toBe('exit');
      expect(locked.status, `seed ${i}: exit must stay locked`).toBe('playing');

      const won = walk({ ...state, floorBossDefeated: true }, path);
      expect(won.status, `seed ${i}: exit must open after the boss`).toBe('won');
    }
  });

  it('lets a player already on the exit leave at the end of the turn once the boss falls', () => {
    const state = createNewGame('stand-on-exit');
    const locked = walk(state, pathToExit(state));
    expect(applyAction(locked, { type: 'endTurn' }).status).toBe('playing');

    const unlocked = applyAction({ ...locked, floorBossDefeated: true }, { type: 'endTurn' });
    expect(unlocked.status).toBe('won');
  });

  it('descends to the next floor once the boss is defeated', () => {
    const state = { ...createNewGame('descend', 2), floorBossDefeated: true };
    const next = walk(state, pathToExit(state));
    expect(next.floor).toBe(2);
    expect(next.floorBossDefeated).toBe(false);
    expect(next.player.position).toEqual(roomCenter(getRoom(next.map, next.map.startRoomId)));
  });

  it('wins when reaching the final exit with the boss defeated', () => {
    const base = createNewGame('victory', 1);
    const state = { ...base, floorBossDefeated: true };
    const won = walk(state, pathToExit(state));
    expect(won.status).toBe('won');
    expect(applyAction(won, { type: 'endTurn' })).toBe(won);
  });

  it('does not mutate the previous state', () => {
    const state = createNewGame('immutable');
    const snapshot = structuredClone(state);
    const dir = DIRECTIONS.find((d) => isPassable(state.map, step(state.player.position, d)))!;
    applyAction(state, { type: 'move', direction: dir });
    applyAction(state, { type: 'endTurn' });
    expect(state).toEqual(snapshot);
  });
});
