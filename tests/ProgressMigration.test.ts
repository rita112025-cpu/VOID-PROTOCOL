import { describe, expect, it } from 'vitest';
import { parseProgress, type RunRecord } from '../src/systems/ProgressSchema';
import { PROGRESS_KEY, createProgressStore } from '../src/systems/ProgressStore';
import v1Raw from './fixtures/progress-v1.json?raw';

/** The recorded file's exact bytes; see tests/fixtures/README.md. Do NOT update to make a test pass. */
const V1_SHA256 = 'c4816b931485a9a89539e834a70aaddbe018523a0b205c125e7a43305e24c34a';

const v1Runs = (JSON.parse(v1Raw) as { runs: Array<Omit<RunRecord, 'difficulty' | 'perk'>> }).runs;
const upgraded: RunRecord[] = v1Runs.map((run) => ({ ...run, difficulty: 'standard', perk: null }));
/** By hand: a standard win, level 3 in the second run, the boss in the third, and three runs. */
const EARNED = ['hard', 'repair-training', 'strike-training', 'pulse-training'];

function setup(raw: string, fail = false) {
  const data = new Map([[PROGRESS_KEY, raw]]);
  const store = createProgressStore({
    storage: {
      getItem: (key) => data.get(key) ?? null,
      setItem: (key, value) => {
        if (fail) throw new DOMException('full', 'QuotaExceededError');
        data.set(key, value);
      },
    },
    now: () => 1000,
  });
  return { data, store };
}

describe('the recorded version 1 progress', () => {
  it('is the exact file that was recorded', async () => {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(v1Raw));
    expect([...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('')).toBe(V1_SHA256);
  });

  it('loads with every run intact, as standard runs, and grants what they had earned', () => {
    expect(v1Runs).toHaveLength(3);
    expect(parseProgress(v1Raw)).toEqual({ kind: 'ok', runs: upgraded, unlocked: EARNED });
  });

  it('is not rewritten by loading', () => {
    const { data, store } = setup(v1Raw);
    store.load();
    expect(data.get(PROGRESS_KEY)).toBe(v1Raw);
  });

  it('becomes version 2 at the next recorded run, keeping runs and unlocks', () => {
    const { data, store } = setup(v1Raw);
    const next: RunRecord = { ...upgraded[0]!, id: 'next', difficulty: 'hard', perk: 'pulse-training' };
    expect(store.record(next)).toEqual({ ok: true, change: 'added', backupKey: null });
    expect(JSON.parse(data.get(PROGRESS_KEY)!)).toEqual({ version: 2, savedAt: 1000, runs: [...upgraded, next], unlocked: EARNED });
  });

  it('is left exactly as it was when the upgrade cannot be written', () => {
    const { data, store } = setup(v1Raw, true);
    expect(store.record({ ...upgraded[0]!, id: 'next' })).toMatchObject({ ok: false, error: 'write-failed' });
    expect([...data]).toEqual([[PROGRESS_KEY, v1Raw]]);
  });

  it('keeps its unlocks when cleared', () => {
    const { store } = setup(v1Raw);
    store.clear();
    expect(store.load()).toEqual({ kind: 'ok', runs: [], unlocked: EARNED });
  });

  it('a damaged version 1 run is still reported as corrupt', () => {
    expect(parseProgress(v1Raw.replace('"turns":18', '"turns":0'))).toEqual({ kind: 'corrupt', reason: 'run.turns is invalid' });
  });
});

describe('version 2 fields', () => {
  const file = (run: object, unlocked: unknown = []) => JSON.stringify({ version: 2, savedAt: 1, runs: [{ ...upgraded[0], ...run }], unlocked });

  it.each([
    [{ difficulty: 'nightmare' }, 'run.difficulty is invalid'],
    [{ difficulty: undefined }, 'run.difficulty is invalid'],
    [{ perk: 'flight' }, 'run.perk is invalid'],
    [{ perk: undefined }, 'run.perk is invalid'],
  ])('rejects %o', (patch, reason) => {
    expect(parseProgress(file(patch))).toEqual({ kind: 'corrupt', reason });
  });

  it.each([
    [undefined, 'unlocked is not a list'],
    [{}, 'unlocked is not a list'],
    [['standard'], 'unlocked has an unknown id'],
    [['hard', 'hard'], 'unlocked repeats an id'],
  ])('rejects unlocked = %j', (unlocked, reason) => {
    expect(parseProgress(JSON.stringify({ version: 2, savedAt: 1, runs: [], unlocked }))).toEqual({ kind: 'corrupt', reason });
  });
});
