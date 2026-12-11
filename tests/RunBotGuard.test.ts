import { describe, expect, it, vi } from 'vitest';
import { createNewGame, type GameAction } from '../src/core/GameEngine';
import type { GameState } from '../src/core/GameState';
import { roomCenter } from '../src/world/GameMap';
import { withPlayer } from './helpers/loadout';
import { REFUSALS_BEFORE_END, runBot } from './sim/simulate';

/**
 * runBot must end even when a bot only sends refused answers to a dialog that blocks endTurn
 * (Phase 4 step 2 review: the forced endTurn is refused too, so the turn never advances).
 * The real bots never do this, so `decide` is replaced by one that always sends `wrongAnswer`.
 */
let wrongAnswer: GameAction = { type: 'endTurn' };
vi.mock('./sim/bots', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./sim/bots')>()),
  decide: () => wrongAnswer,
}));

function withPendingEvent(): GameState {
  const base = createNewGame('guard-event');
  const room = base.map.rooms.find((r) => r.type === 'event')!;
  const state: GameState = { ...base, events: [{ roomId: room.id, kind: 'power-failure', resolved: false }], pendingEvent: { roomId: room.id, kind: 'power-failure' } };
  return withPlayer(state, { position: roomCenter(room), stats: { energy: 0 } });
}

function withSkillOffer(): GameState {
  const base = createNewGame('guard-skill');
  return { ...base, player: { ...base.player, skillOffer: ['power-strike', 'pulse-wave', 'tough-hide'], skillPicks: 1 } };
}

describe('runBot ends when every action, endTurn included, is refused', () => {
  it.each([
    ['a pending event, an option the player cannot afford', withPendingEvent, { type: 'chooseEvent', option: 'A' } as const],
    ['a pending skill choice, a skill not offered', withSkillOffer, { type: 'chooseSkill', skill: 'lung-capacity' } as const],
  ])('%s: stuck, without advancing the turn', (_name, makeStart, answer) => {
    wrongAnswer = answer;
    const start = makeStart();
    let steps = 0;
    const result = runBot('guard', 'explorer', { start, onStep: () => (steps += 1) });
    expect(result.outcome).toBe('stuck');
    expect(result.turns).toBe(start.turn);
    // REFUSALS_BEFORE_END refused answers, then one refused endTurn.
    expect(steps).toBe(REFUSALS_BEFORE_END + 1);
  });
});
