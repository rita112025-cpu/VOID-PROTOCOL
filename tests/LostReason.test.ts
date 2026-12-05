import { describe, expect, it } from 'vitest';
import { applyAction, createNewGame, startRun } from '../src/core/GameEngine';
import { runEnemyPhase } from '../src/combat/CombatEngine';
import { isGameState, validateGameState } from '../src/systems/SaveSchema';
import { createSaveSystem, type StorageLike } from '../src/systems/SaveSystem';
import { arena, corridor } from './helpers/arena';

function roundTrip(state: unknown) {
  const data = new Map<string, string>();
  const storage: StorageLike = { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) };
  const saves = createSaveSystem({ storage, now: () => 1 });
  saves.save('auto', state as never);
  return saves.load('auto');
}

const robotAdjacent = (hp: number) =>
  arena(corridor(12), { player: { x: 5, y: 1 }, hp, enemies: [{ kind: 'robot', position: { x: 4, y: 1 } }] });

describe("lostReason: set exactly when an enemy defeats the player", () => {
  it("is 'enemy' when the enemy phase takes the last HP, and the state is valid and saves back identically", () => {
    const lost = runEnemyPhase(robotAdjacent(4));
    expect(lost.status).toBe('lost');
    expect(lost.player.stats.hp).toBe(0);
    expect(lost.lostReason).toBe('enemy');
    expect(validateGameState(JSON.parse(JSON.stringify(lost)))).toBeNull();
    const loaded = roundTrip(lost);
    expect(loaded.kind === 'ok' && loaded.state).toEqual(lost);
  });

  it('is null while the player survives the same hit', () => {
    const hurt = runEnemyPhase(robotAdjacent(5));
    expect(hurt.status).toBe('playing');
    expect(hurt.player.stats.hp).toBe(1);
    expect(hurt.lostReason).toBeNull();
  });

  it('is null in a fresh game, after ordinary moves, and after a real run turn', () => {
    expect(createNewGame('lr').lostReason).toBeNull();
    let state = startRun('lr');
    expect(state.lostReason).toBeNull();
    state = applyAction(state, { type: 'move', direction: 'right' });
    state = applyAction(state, { type: 'endTurn' });
    expect(state.status).toBe('playing');
    expect(state.lostReason).toBeNull();
  });

  it('once lost, nothing changes the state any more (reason stays)', () => {
    const lost = runEnemyPhase(robotAdjacent(4));
    expect(applyAction(lost, { type: 'endTurn' })).toBe(lost);
    expect(applyAction(lost, { type: 'move', direction: 'left' })).toBe(lost);
  });
});

describe('the lost ⇔ lostReason rule in the save validation', () => {
  const base = JSON.parse(JSON.stringify(createNewGame('lr-rule'))) as Record<string, any>;
  const lostState = () => {
    const copy = structuredClone(base);
    copy.status = 'lost';
    copy.lostReason = 'enemy';
    copy.player.stats.hp = 0;
    return copy;
  };

  it('accepts both lost reasons on a lost state', () => {
    for (const reason of ['enemy', 'suffocation']) {
      const state = lostState();
      state.lostReason = reason;
      expect(isGameState(state), reason).toBe(true);
    }
  });

  it.each([
    ['lost without a reason', (s: Record<string, any>) => ((s.status = 'lost'), (s.player.stats.hp = 0))],
    ['a reason while playing', (s: Record<string, any>) => (s.lostReason = 'enemy')],
    ['an unknown reason', (s: Record<string, any>) => ((s.status = 'lost'), (s.player.stats.hp = 0), (s.lostReason = 'boredom'))],
    ['a reason on a won run', (s: Record<string, any>) => ((s.status = 'won'), (s.lostReason = 'enemy'))],
    ['0 HP while still playing', (s: Record<string, any>) => (s.player.stats.hp = 0)],
    ['lostReason missing', (s: Record<string, any>) => delete s.lostReason],
  ])('rejects %s', (_name, mutate) => {
    const state = structuredClone(base);
    mutate(state);
    expect(isGameState(state)).toBe(false);
  });
});
