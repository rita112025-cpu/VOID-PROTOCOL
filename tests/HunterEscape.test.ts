import { describe, expect, it } from 'vitest';
import { applyAction } from '../src/core/GameEngine';
import type { GameState } from '../src/core/GameState';
import { ENEMY_DEFS, SEARCH_TURNS } from '../src/data/enemies';
import { validateGameState } from '../src/systems/SaveSchema';
import { arena, corridor, enemyById } from './helpers/arena';

/**
 * The Hunter (speed 3, senses by walking distance up to 20) against a player who
 * runs straight away at 4 tiles per turn. The player gains 1 tile per turn, so
 * the Hunter loses them at distance 21 and gives up after searching. The player
 * must keep running for the whole test: stopping would let the Hunter, walking to
 * the last spot it saw, come back into range.
 */

const START_GAP = 10; // D0: walking distance between Hunter and player before turn 1

function build(hp?: number): GameState {
  return arena(corridor(120), {
    player: { x: 1 + START_GAP, y: 1 },
    ...(hp === undefined ? {} : { hp }),
    enemies: [{ kind: 'hunter', position: { x: 1, y: 1 }, aiState: 'chase', lastSeen: { x: 1 + START_GAP, y: 1 } }],
  });
}

interface Turn {
  turn: number;
  /** Walking distance the Hunter measures at the start of its phase (player already moved). */
  measured: number;
  after: GameState;
}

/** Runs the player 4 tiles to the right and ends the turn, `turns` times. */
function run(initial: GameState, turns: number): Turn[] {
  let state = initial;
  const turnsRun: Turn[] = [];
  for (let n = 1; n <= turns; n++) {
    for (let i = 0; i < 4; i++) state = applyAction(state, { type: 'move', direction: 'right' });
    const measured = state.player.position.x - enemyById(state, 1).position.x;
    state = applyAction(state, { type: 'endTurn' });
    expect(validateGameState(JSON.parse(JSON.stringify(state))), `turn ${n}`).toBeNull();
    turnsRun.push({ turn: n, measured, after: state });
  }
  return turnsRun;
}

describe('a player running from a Hunter in a long straight corridor', () => {
  const hunter = ENEMY_DEFS.hunter;

  it('the Hunter is slower than the player and senses at walking distance 20', () => {
    expect(hunter.speed).toBe(3);
    expect(hunter.senseRange).toBe(20);
    expect(build().player.stats.movement).toBe(4);
  });

  const turns = run(build(), 16);
  const at = (n: number) => turns[n - 1]!;

  it('while the Hunter keeps walking its full 3 tiles (turns 1–13), it measures D0 + n + 3: the gap grows by one tile a turn', () => {
    // From turn 14 on the Hunter stands on the last seen spot and does not move, so the gap then grows by 4 a turn.
    for (const { turn, measured } of turns.slice(0, 13)) {
      expect(measured, `turn ${turn}`).toBe(START_GAP + turn + 3);
    }
    expect(at(14).measured).toBe(at(13).measured + 2); // turn 13 only walked 2 tiles, then it stopped
  });

  it('turns 1–7: still in range (14 … 20), so the Hunter keeps chasing', () => {
    for (let n = 1; n <= 7; n++) {
      expect(at(n).measured).toBeLessThanOrEqual(20);
      expect(enemyById(at(n).after, 1).aiState, `turn ${n}`).toBe('chase');
    }
    expect(at(7).measured).toBe(20);
    // Last seen at the player's position after their move on turn 7, now 17 tiles behind it.
    const hunter7 = enemyById(at(7).after, 1);
    expect(hunter7.lastSeen!.x - hunter7.position.x).toBe(17);
  });

  it('turn 8: the gap is 21, the Hunter loses the player and starts to search with the full count', () => {
    expect(at(8).measured).toBe(21);
    const e = enemyById(at(8).after, 1);
    expect(e.aiState).toBe('search');
    expect(e.searchTurnsLeft).toBe(SEARCH_TURNS);
  });

  it('turns 8–13: it walks 17 tiles to the last seen spot without the count moving, and is never idle on the way', () => {
    for (let n = 8; n <= 13; n++) {
      const e = enemyById(at(n).after, 1);
      expect([e.aiState, e.searchTurnsLeft], `turn ${n}`).toEqual(['search', SEARCH_TURNS]);
    }
    const lastSeenX = enemyById(at(8).after, 1).lastSeen!.x;
    expect(enemyById(at(12).after, 1).position.x).toBe(lastSeenX - 2);
    expect(enemyById(at(13).after, 1).position.x).toBe(lastSeenX); // arrives on turn 13
  });

  it('turns 14–16: it counts 2, 1, 0 and goes back to idle on turn 16', () => {
    expect(enemyById(at(14).after, 1)).toMatchObject({ aiState: 'search', searchTurnsLeft: 2 });
    expect(enemyById(at(15).after, 1)).toMatchObject({ aiState: 'search', searchTurnsLeft: 1 });
    expect(enemyById(at(16).after, 1)).toMatchObject({ aiState: 'idle', searchTurnsLeft: 0, lastSeen: null });
  });

  it('the player is never hurt', () => {
    for (const { after } of turns) expect(after.player.stats.hp).toBe(30);
  });
});

describe('the same chase when the player is badly hurt (hp 10 of 30)', () => {
  const turns = run(build(10), 16);

  it('the Hunter never gives up: it stays in "chase" and waits at the last spot it saw', () => {
    for (const { turn, after } of turns) {
      expect(enemyById(after, 1).aiState, `turn ${turn}`).toBe('chase');
      expect(enemyById(after, 1).searchTurnsLeft).toBe(0);
    }
    const last = enemyById(turns[15]!.after, 1);
    expect(last.position).toEqual(last.lastSeen);
  });
});
