import { describe, expect, it } from 'vitest';
import { PROGRESS_KEY, createProgressStore } from '../src/systems/ProgressStore';
import { MAX_RUNS, type RunRecord } from '../src/systems/ProgressSchema';
import { slotKey, type StorageLike } from '../src/systems/SaveSystem';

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
const win = (id: string) => run(id, { result: 'won', lostReason: null, bossDefeated: true });

/** Map-backed storage that counts writes; `onSet` may throw or change what is stored. */
function setup(initial: Record<string, string> = {}, onSet: (key: string, value: string) => string = (_, value) => value) {
  const data = new Map(Object.entries(initial));
  let writes = 0;
  const storage: StorageLike = {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      writes++;
      data.set(key, onSet(key, value));
    },
  };
  return { data, storage, store: createProgressStore({ storage, now: () => 1000 }), writes: () => writes };
}
const full = (): never => {
  throw new DOMException('full', 'QuotaExceededError');
};

const CORRUPT = '{"version":1,"savedAt":1,"runs":[{"id":""}]} ';
const TOO_NEW = '{"version":3,"future":"\u8cc7\u6599"}';
const BACKUP = `${PROGRESS_KEY}:backup:1000`;

describe('load', () => {
  it.each([
    ['nothing', {}, 'empty'],
    ['a corrupt record', { [PROGRESS_KEY]: CORRUPT }, 'corrupt'],
    ['a newer record', { [PROGRESS_KEY]: TOO_NEW }, 'too-new'],
    ['a valid record', { [PROGRESS_KEY]: JSON.stringify({ version: 1, savedAt: 1, runs: [run('a')] }) }, 'ok'],
  ])('reports %s without ever writing', (_, initial, kind) => {
    const { store, writes, data } = setup(initial as Record<string, string>);
    expect(store.load().kind).toBe(kind);
    expect(store.load().kind).toBe(kind);
    expect(writes()).toBe(0);
    expect(Object.fromEntries(data)).toEqual(initial);
  });
});

describe('record', () => {
  it('writes a version 1 envelope that loads back the same', () => {
    const { store, data } = setup();
    expect(store.record(run('a'))).toEqual({ ok: true, change: 'added', backupKey: null });
    expect(JSON.parse(data.get(PROGRESS_KEY)!)).toEqual({ version: 2, savedAt: 1000, runs: [run('a')], unlocked: [] });
    expect(store.load()).toEqual({ kind: 'ok', runs: [run('a')], unlocked: [] });
    expect([...data.keys()]).toEqual([PROGRESS_KEY]);
  });

  it('the same run again is one record and no second write; a later win upgrades it', () => {
    const { store, writes } = setup();
    store.record(run('a'));
    expect(store.record(run('a', { endedAt: 9 }))).toEqual({ ok: true, change: 'unchanged', backupKey: null });
    expect(writes()).toBe(1);
    expect(store.record(win('a'))).toMatchObject({ ok: true, change: 'upgraded' });
    expect(store.record(run('a'))).toMatchObject({ ok: true, change: 'unchanged' });
    expect(store.load()).toEqual({ kind: 'ok', runs: [win('a')], unlocked: ['hard', 'strike-training'] });
  });

  it('keeps runs another tab added after this store was created', () => {
    const { store, storage } = setup();
    store.record(run('a'));
    createProgressStore({ storage, now: () => 2000 }).record(run('b'));
    store.record(run('c'));
    expect(store.load()).toEqual({ kind: 'ok', runs: [run('a'), run('b'), run('c')], unlocked: ['pulse-training'] });
  });

  it('a full record stays readable after one more run', () => {
    const runs = Array.from({ length: MAX_RUNS }, (_, i) => run(`r${i}`));
    const { store } = setup({ [PROGRESS_KEY]: JSON.stringify({ version: 1, savedAt: 1, runs }) });
    expect(store.record(run('new')).ok).toBe(true);
    const loaded = store.load();
    expect(loaded.kind === 'ok' && [loaded.runs.length, loaded.runs[0]!.id, loaded.runs.at(-1)!.id]).toEqual([MAX_RUNS, 'r1', 'new']);
  });

  it('refuses an invalid run without touching storage', () => {
    const { store, writes } = setup();
    expect(store.record(run('a', { turns: 0 }))).toEqual({ ok: false, error: 'invalid-run', detail: 'run.turns is invalid' });
    expect(writes()).toBe(0);
  });
});

/** Recording and clearing replace the record, so both must protect what is there. */
const REPLACE = [
  ['record', (store: ReturnType<typeof createProgressStore>) => store.record(run('a')), [run('a')]],
  ['clear', (store: ReturnType<typeof createProgressStore>) => store.clear(), []],
] as const;

describe.each(REPLACE)('%s protects the stored data', (_, act, after) => {
  it('backs a corrupt record up verbatim, then starts over', () => {
    const { store, data } = setup({ [PROGRESS_KEY]: CORRUPT });
    expect(act(store)).toMatchObject({ ok: true, backupKey: BACKUP });
    expect(data.get(BACKUP)).toBe(CORRUPT);
    expect(store.load()).toEqual({ kind: 'ok', runs: after, unlocked: [] });
  });

  it('never overwrites an earlier backup', () => {
    const { store, data } = setup({ [PROGRESS_KEY]: CORRUPT, [BACKUP]: 'older' });
    expect(act(store)).toMatchObject({ ok: true, backupKey: `${BACKUP}:1` });
    expect(data.get(BACKUP)).toBe('older');
    expect(data.get(`${BACKUP}:1`)).toBe(CORRUPT);
  });

  it.each([
    ['throws', full],
    ['stores something else', (_key: string, value: string) => value.trim()],
  ])('leaves a corrupt record alone when the backup %s', (_name, onSet) => {
    const { store, data } = setup({ [PROGRESS_KEY]: CORRUPT }, onSet);
    expect(act(store)).toMatchObject({ ok: false, error: 'backup-failed' });
    expect(data.get(PROGRESS_KEY)).toBe(CORRUPT);
  });

  it('refuses a newer record: not overwritten, not backed up', () => {
    const { store, data, writes } = setup({ [PROGRESS_KEY]: TOO_NEW });
    expect(act(store)).toMatchObject({ ok: false, error: 'too-new' });
    expect(writes()).toBe(0);
    expect(Object.fromEntries(data)).toEqual({ [PROGRESS_KEY]: TOO_NEW });
  });

  it('reports a full storage and keeps the previous record', () => {
    const before = JSON.stringify({ version: 1, savedAt: 1, runs: [run('old')] });
    const { store, data } = setup({ [PROGRESS_KEY]: before }, full);
    expect(act(store)).toEqual({ ok: false, error: 'write-failed', detail: 'QuotaExceededError: full' });
    expect(Object.fromEntries(data)).toEqual({ [PROGRESS_KEY]: before });
  });

  it('reports a blocked storage instead of throwing', () => {
    const blocked = (): never => {
      throw new Error('denied');
    };
    const store = createProgressStore({ storage: { getItem: blocked, setItem: blocked }, now: () => 1 });
    expect(store.load()).toEqual({ kind: 'unavailable', reason: 'Error: denied' });
    expect(act(store)).toEqual({ ok: false, error: 'read-failed', detail: 'Error: denied' });
  });

  it('changes no other key: saves, their backups, settings and other sites on the same origin', () => {
    const others = {
      [slotKey('auto')]: 'auto',
      [slotKey('manual')]: 'manual',
      [`${slotKey('auto')}:backup:1`]: 'old auto',
      'void-protocol:settings': 'settings',
      'another-site': 'data',
    };
    const { store, data } = setup({ ...others, [PROGRESS_KEY]: JSON.stringify({ version: 1, savedAt: 1, runs: [] }) });
    expect(act(store).ok).toBe(true);
    const rest = Object.fromEntries(data);
    delete rest[PROGRESS_KEY];
    expect(rest).toEqual(others);
  });
});

describe('clear', () => {
  it('empties the record, keeps it usable, and works with nothing stored', () => {
    const { store } = setup();
    expect(store.clear()).toEqual({ ok: true, backupKey: null });
    store.record(run('a'));
    expect(store.clear()).toEqual({ ok: true, backupKey: null });
    expect(store.load()).toEqual({ kind: 'ok', runs: [], unlocked: [] });
    expect(store.record(run('a'))).toMatchObject({ ok: true, change: 'added' });
  });
});
