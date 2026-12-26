import { describe, expect, it } from 'vitest';
import { describeRecordFailure, recordFinishedRun, runRecord } from '../src/components/runResult';
import { applyAction, startRun } from '../src/core/GameEngine';
import type { GameState } from '../src/core/GameState';
import { validateRun } from '../src/systems/ProgressSchema';
import { createProgressStore } from '../src/systems/ProgressStore';
import { decide } from './sim/bots';
import { withPlayer } from './helpers/loadout';

const base = startRun('result');
const lost: GameState = { ...base, status: 'lost', lostReason: 'enemy' };
const won: GameState = { ...base, status: 'won', bossEncounter: 'defeated', boss: null };
const run = { id: 'run-a' };

function memoryStore() {
  const data = new Map<string, string>();
  const store = createProgressStore({
    storage: { getItem: (key) => data.get(key) ?? null, setItem: (key, value) => void data.set(key, value) },
    now: () => 1,
  });
  const runs = () => {
    const loaded = store.load();
    return loaded.kind === 'ok' ? loaded.runs : [];
  };
  return { data, store, runs };
}

describe('runRecord', () => {
  it('is null while the run is being played', () => {
    expect(runRecord(base, 'a', 1)).toBeNull();
  });

  it('describes a win with its gear and skills', () => {
    const state = withPlayer(
      { ...won, turn: 32 },
      { stats: { level: 3 }, equipment: { weapon: 'railgun', armor: 'light-armor', chip: 'damage-boost' }, skills: [{ id: 'power-strike', level: 2 }] },
    );
    const record = runRecord(state, 'a', 99)!;
    expect(record).toStrictEqual({
      id: 'a',
      endedAt: 99,
      seed: 'result',
      difficulty: 'standard',
      perk: null,
      result: 'won',
      lostReason: null,
      turns: 32,
      level: 3,
      bossDefeated: true,
      weapon: 'railgun',
      armor: 'light-armor',
      chip: 'damage-boost',
      skills: [{ id: 'power-strike', level: 2 }],
    });
    expect(validateRun(record)).toBeNull();
  });

  it.each(['enemy', 'suffocation', 'event'] as const)('describes a loss by %s, boss still standing', (lostReason) => {
    const record = runRecord({ ...lost, lostReason }, 'a', 1)!;
    expect(record).toMatchObject({ result: 'lost', lostReason, bossDefeated: false, weapon: null });
    expect(validateRun(record)).toBeNull();
  });

  it('a run lost after the boss fell still counts the boss', () => {
    expect(runRecord({ ...lost, bossEncounter: 'defeated', boss: null }, 'a', 1)!.bossDefeated).toBe(true);
  });
});

describe('recordFinishedRun', () => {
  it('watching a whole played run, state by state, leaves exactly one record', () => {
    for (const [seed, result] of [['T2722', 'won'], ['32', 'lost']] as const) {
      const { store, runs } = memoryStore();
      let state = startRun(seed);
      for (let i = 0; i < 1000 && state.status === 'playing'; i++) {
        expect(recordFinishedRun(store, state, run, i)).toBeNull();
        state = applyAction(state, decide(state, seed === '32' ? 'fighter' : 'looter'));
      }
      recordFinishedRun(store, state, run, 5000);
      recordFinishedRun(store, state, run, 5001);
      expect(runs()).toHaveLength(1);
      expect(runs()[0]).toMatchObject({ id: 'run-a', seed, result, endedAt: 5000, turns: state.turn });
    }
  });

  it('the same run reloaded: lost then won becomes a win, won then lost stays a win', () => {
    for (const order of [[lost, won], [won, lost]]) {
      const { store, runs } = memoryStore();
      for (const state of order) recordFinishedRun(store, state, run, 1);
      expect(runs().map((r) => r.result)).toEqual(['won']);
    }
  });

  it('two runs of the same seed are two records', () => {
    const { store, runs } = memoryStore();
    recordFinishedRun(store, lost, run, 1);
    recordFinishedRun(store, lost, { id: 'run-b' }, 2);
    expect(runs().map((r) => r.id)).toEqual(['run-a', 'run-b']);
  });

  it('a run without an id can end but is not recorded', () => {
    const { store, data } = memoryStore();
    expect(recordFinishedRun(store, won, undefined, 1)).toBeNull();
    expect(data.size).toBe(0);
  });
});

describe('describeRecordFailure', () => {
  it('says the run was not recorded and why', () => {
    expect(describeRecordFailure({ ok: false, error: 'write-failed', detail: 'QuotaExceededError: full' })).toBe('這一局沒有記錄成功（QuotaExceededError: full）。');
    expect(describeRecordFailure({ ok: false, error: 'too-new', detail: 'x' })).toContain('請重新整理頁面');
  });
});
