import { describe, expect, it } from 'vitest';
import { DIFFICULTY_IDS, PERK_IDS, UNLOCK_IDS, UNLOCK_RULES } from '../src/data/runSetup';
import { MAX_RUNS, type RunRecord } from '../src/systems/ProgressSchema';
import { PROGRESS_KEY, createProgressStore } from '../src/systems/ProgressStore';
import { newUnlocks } from '../src/systems/unlocks';

const run = (id: string, patch: Partial<RunRecord> = {}): RunRecord => ({
  id,
  endedAt: 1,
  seed: 's',
  difficulty: 'standard',
  perk: null,
  result: 'lost',
  lostReason: 'enemy',
  turns: 5,
  level: 1,
  bossDefeated: false,
  weapon: null,
  armor: null,
  chip: null,
  skills: [],
  ...patch,
});
const WON = { result: 'won', lostReason: null } as const;

function setup(initial?: object) {
  const data = new Map<string, string>(initial === undefined ? [] : [[PROGRESS_KEY, JSON.stringify(initial)]]);
  const store = createProgressStore({
    storage: { getItem: (key) => data.get(key) ?? null, setItem: (key, value) => void data.set(key, value) },
    now: () => 1000,
  });
  const loaded = () => {
    const result = store.load();
    if (result.kind !== 'ok') throw new Error(result.kind);
    return result;
  };
  return { store, loaded };
}

describe('newUnlocks', () => {
  it('everything but the standard difficulty is locked at first, and has a rule', () => {
    expect([...UNLOCK_IDS].sort()).toEqual([...DIFFICULTY_IDS.filter((id) => id !== 'standard'), ...PERK_IDS].sort());
    expect(Object.keys(UNLOCK_RULES).sort()).toEqual([...UNLOCK_IDS].sort());
    expect(newUnlocks([], [])).toEqual([]);
  });

  it.each([
    ['hard', [run('a', { bossDefeated: false, level: 2 }), run('b', { ...WON, difficulty: 'hard' })], [run('a', WON)]],
    ['extreme', [run('a', WON), run('b', { difficulty: 'hard' })], [run('a', { ...WON, difficulty: 'hard' })]],
    ['repair-training', [run('a', { level: 2 })], [run('a', { level: 3 })]],
    ['strike-training', [run('a', WON)], [run('a', { bossDefeated: true })]],
    ['pulse-training', [run('a'), run('b')], [run('a'), run('b'), run('c')]],
  ] as const)('%s: not just before its condition, exactly at it', (id, before, at) => {
    expect(newUnlocks(before, [])).not.toContain(id);
    expect(newUnlocks(at, [])).toContain(id);
  });

  it('never repeats what is already unlocked', () => {
    expect(newUnlocks([run('a', WON)], ['hard'])).toEqual([]);
  });
});

describe('unlocking through the store', () => {
  it('reports only what this run unlocked, and stores it once', () => {
    const { store, loaded } = setup();
    expect(store.record(run('a', { level: 3 }))).toEqual({ ok: true, change: 'added', backupKey: null, unlocked: ['repair-training'] });
    expect(store.record(run('b', { level: 3 }))).toEqual({ ok: true, change: 'added', backupKey: null });
    expect(store.record(run('c'))).toMatchObject({ unlocked: ['pulse-training'] });
    expect(loaded().unlocked).toEqual(['repair-training', 'pulse-training']);
  });

  it('recording the same run again unlocks nothing; turning its loss into a win does', () => {
    const { store, loaded } = setup();
    store.record(run('a'));
    expect(store.record(run('a'))).not.toHaveProperty('unlocked');
    expect(store.record(run('a', WON))).toMatchObject({ change: 'upgraded', unlocked: ['hard'] });
    expect(loaded().unlocked).toEqual(['hard']);
  });

  it('stays unlocked when the run that earned it is dropped or cleared', () => {
    const runs = [run('best', WON), ...Array.from({ length: MAX_RUNS - 1 }, (_, i) => run(`r${i}`))];
    const { store, loaded } = setup({ version: 2, savedAt: 1, runs, unlocked: ['hard', 'pulse-training'] });
    store.record(run('new'));
    expect(loaded().runs.some((r) => r.result === 'won')).toBe(false);
    expect(loaded().unlocked).toEqual(['hard', 'pulse-training']);
    expect(store.clear()).toEqual({ ok: true, backupKey: null });
    expect(loaded()).toEqual({ kind: 'ok', runs: [], unlocked: ['hard', 'pulse-training'] });
  });
});
