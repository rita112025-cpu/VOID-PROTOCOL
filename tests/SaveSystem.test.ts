import { describe, expect, it } from 'vitest';
import { applyAction, createNewGame, type GameAction } from '../src/core/GameEngine';
import type { GameState } from '../src/core/GameState';
import { RandomGenerator } from '../src/core/RandomGenerator';
import { DIRECTIONS } from '../src/core/geometry';
import {
  SAVE_VERSION,
  createSaveSystem,
  parseSave,
  type CorruptCode,
  slotKey,
  type Migration,
  type SaveSystem,
  type StorageLike,
} from '../src/systems/SaveSystem';

/** In-memory Web Storage with hooks to simulate browser failures. */
class MemoryStorage implements StorageLike {
  readonly data = new Map<string, string>();
  failSetItem: ((key: string) => boolean) | null = null;
  failGetItem = false;
  corruptReadBack = false;

  getItem(key: string): string | null {
    if (this.failGetItem) throw new DOMException('access denied', 'SecurityError');
    const value = this.data.get(key) ?? null;
    return this.corruptReadBack && value !== null && key.includes(':backup:') ? `${value}#` : value;
  }

  setItem(key: string, value: string): void {
    if (this.failSetItem?.(key)) throw new DOMException('quota exceeded', 'QuotaExceededError');
    this.data.set(key, value);
  }

  backupKeys(): string[] {
    return [...this.data.keys()].filter((k) => k.includes(':backup:'));
  }
}

function setup(): { storage: MemoryStorage; saves: SaveSystem } {
  const storage = new MemoryStorage();
  let clock = 1_000;
  const saves = createSaveSystem({ storage, now: () => clock++ });
  return { storage, saves };
}

/** Deterministic action script mixing moves and turn ends. */
function script(length: number): GameAction[] {
  return Array.from({ length }, (_, i): GameAction =>
    i % 5 === 4 ? { type: 'endTurn' } : { type: 'move', direction: DIRECTIONS[(i * 7) % 4]! },
  );
}

/** Stand-in for later phases' random draws: advances the run RNG stored in the state. */
function drawRandom(state: GameState, count: number): { state: GameState; values: number[] } {
  const rng = RandomGenerator.fromState(state.rngState);
  const values = Array.from({ length: count }, () => rng.next());
  return { state: { ...state, rngState: rng.getState() }, values };
}

function run(state: GameState, actions: GameAction[]): GameState {
  return actions.reduce((s, action) => drawRandom(applyAction(s, action), 1).state, state);
}

const CORRUPT_CASES: Array<[string, string]> = [
  ['non-JSON text', '{not json'],
  ['a too-new version', JSON.stringify({ version: SAVE_VERSION + 1, savedAt: 1, state: {} })],
  ['missing fields', JSON.stringify({ version: SAVE_VERSION, savedAt: 1, state: { seed: 'x' } })],
  ['a missing version', JSON.stringify({ savedAt: 1, state: {} })],
  ['a JSON null', 'null'],
  ['a log entry with a non-string message', withLog([{ turn: 1, message: {} }])],
  ['a null log entry', withLog([null])],
];

/** A save that is valid except for its `log` field. */
function withLog(log: unknown[]): string {
  return JSON.stringify({ version: SAVE_VERSION, savedAt: 1, state: { ...createNewGame('log-case'), log } });
}

describe('SaveSystem round-trip', () => {
  it('reports an empty slot', () => {
    expect(setup().saves.load('auto')).toEqual({ kind: 'empty' });
  });

  it('restores an identical state, including map, player and RNG state', () => {
    const { saves } = setup();
    const state = run(createNewGame('roundtrip'), script(23));
    expect(saves.save('manual', state)).toEqual({ ok: true, backupKey: null });
    const loaded = saves.load('manual');
    expect(loaded.kind).toBe('ok');
    if (loaded.kind !== 'ok') return;
    expect(loaded.state).toEqual(state);
    expect(loaded.migratedFrom).toBeNull();
  });

  it('continues the same game after save/load as a run that never saved', () => {
    const actions = script(60);
    for (const k of [0, 1, 17, 59]) {
      const { saves } = setup();
      const uninterrupted = run(createNewGame('continuity'), actions);

      const beforeSave = run(createNewGame('continuity'), actions.slice(0, k));
      saves.save('auto', beforeSave);
      const loaded = saves.load('auto');
      if (loaded.kind !== 'ok') throw new Error(`load failed at k=${k}`);
      const resumed = run(loaded.state, actions.slice(k));

      expect(resumed, `split at ${k}`).toEqual(uninterrupted);
      expect(drawRandom(resumed, 10).values, `RNG after split at ${k}`).toEqual(
        drawRandom(uninterrupted, 10).values,
      );
    }
  });

  it('keeps manual and auto slots independent', () => {
    const { saves } = setup();
    const a = createNewGame('slot-a');
    const b = createNewGame('slot-b');
    saves.save('auto', a);
    saves.save('manual', b);
    const auto = saves.load('auto');
    const manual = saves.load('manual');
    expect(auto.kind === 'ok' && auto.state.seed).toBe('slot-a');
    expect(manual.kind === 'ok' && manual.state.seed).toBe('slot-b');
  });
});

describe('SaveSystem corrupt and incompatible saves', () => {
  it.each(CORRUPT_CASES)('reports %s as corrupt without writing anything, however often it is loaded', (_, raw) => {
    const { storage, saves } = setup();
    storage.data.set(slotKey('auto'), raw);
    const before = new Map(storage.data);

    expect(saves.load('auto').kind).toBe('corrupt');
    expect(saves.load('auto').kind).toBe('corrupt');
    expect(storage.data).toEqual(before);
  });

  it.each(CORRUPT_CASES)('backs up %s verbatim before a save overwrites it', (_, raw) => {
    const { storage, saves } = setup();
    storage.data.set(slotKey('auto'), raw);
    const state = createNewGame('overwrite');

    const saved = saves.save('auto', state);
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;
    expect(saved.backupKey).not.toBeNull();
    expect(storage.data.get(saved.backupKey!)).toBe(raw);
    const loaded = saves.load('auto');
    expect(loaded.kind === 'ok' && loaded.state).toEqual(state);
  });

  it('keeps every backup when the clock does not advance', () => {
    const storage = new MemoryStorage();
    const saves = createSaveSystem({ storage, now: () => 9 });
    storage.data.set(slotKey('auto'), 'first-garbage');
    saves.save('auto', createNewGame('b1'));
    storage.data.set(slotKey('auto'), 'second-garbage');
    saves.save('auto', createNewGame('b2'));

    const contents = storage.backupKeys().map((key) => storage.data.get(key));
    expect(contents).toEqual(['first-garbage', 'second-garbage']);
  });

  it('never touches the original when the backup write throws QuotaExceededError', () => {
    const { storage, saves } = setup();
    const raw = '{broken';
    storage.data.set(slotKey('auto'), raw);
    storage.failSetItem = (key) => key.includes(':backup:');

    const saved = saves.save('auto', createNewGame('quota'));
    expect(saved.ok).toBe(false);
    expect(!saved.ok && saved.error).toBe('backup-failed');
    expect(storage.data.get(slotKey('auto'))).toBe(raw);
    expect(storage.backupKeys()).toEqual([]);
  });

  it('treats a backup that reads back differently as a failed backup', () => {
    const { storage, saves } = setup();
    const raw = '{broken';
    storage.data.set(slotKey('manual'), raw);
    storage.corruptReadBack = true;

    const saved = saves.save('manual', createNewGame('mismatch'));
    expect(!saved.ok && saved.error).toBe('backup-failed');
    expect(storage.data.get(slotKey('manual'))).toBe(raw);
  });

  it('reports write failures instead of throwing', () => {
    const { storage, saves } = setup();
    storage.failSetItem = () => true;
    const result = saves.save('auto', createNewGame('write-fail'));
    expect(!result.ok && result.error).toBe('write-failed');
  });

  it('reports unavailable storage instead of throwing', () => {
    const { storage, saves } = setup();
    storage.failGetItem = true;
    expect(saves.load('auto').kind).toBe('unavailable');
    const result = saves.save('auto', createNewGame('no-storage'));
    expect(!result.ok && result.error).toBe('read-failed');
  });
});

describe('SaveSystem migrations', () => {
  /** Hand-written v0 fixture: a hypothetical earlier format that named two fields differently. */
  function v0Fixture(): { raw: string; expected: GameState } {
    const expected = createNewGame('legacy');
    const { rngState, floorBossDefeated, ...rest } = expected;
    const legacy = { ...rest, bossDown: floorBossDefeated, rng: rngState };
    return { raw: JSON.stringify({ version: 0, savedAt: 5, state: legacy }), expected };
  }

  const v0ToV1: Migration = (state) => {
    const { bossDown, rng, ...rest } = state as Record<string, unknown>;
    return { ...rest, floorBossDefeated: bossDown, rngState: rng };
  };

  it('migrates a v0 save to v1 through the migration chain', () => {
    const storage = new MemoryStorage();
    const { raw, expected } = v0Fixture();
    storage.data.set(slotKey('auto'), raw);
    const saves = createSaveSystem({ storage, now: () => 9, version: 1, migrations: { 0: v0ToV1 } });

    const loaded = saves.load('auto');
    expect(loaded.kind).toBe('ok');
    if (loaded.kind !== 'ok') return;
    expect(loaded.migratedFrom).toBe(0);
    expect(loaded.state).toEqual(expected);

    saves.save('auto', loaded.state);
    expect(JSON.parse(storage.data.get(slotKey('auto'))!).version).toBe(1);
  });

  it('rejects and backs up a save with no migration path', () => {
    const storage = new MemoryStorage();
    storage.data.set(slotKey('auto'), JSON.stringify({ version: 0, savedAt: 1, state: {} }));
    const saves = createSaveSystem({ storage, now: () => 9, version: 1, migrations: {} });

    const loaded = saves.load('auto');
    expect(loaded.kind === 'corrupt' && loaded.reason).toMatch(/no migration from version 0/);
    expect(storage.backupKeys()).toHaveLength(0);

    saves.save('auto', createNewGame('after-reject'));
    expect(storage.backupKeys()).toHaveLength(1);
  });
});

describe('parseSave error codes', () => {
  const valid = JSON.stringify({ version: SAVE_VERSION, savedAt: 1, state: createNewGame('codes') });
  const v0 = JSON.stringify({ version: 0, savedAt: 1, state: {} });
  const throwing: Migration = () => {
    throw new TypeError('bad legacy field');
  };

  const cases: Array<[CorruptCode, ReturnType<typeof parseSave>]> = [
    ['invalid-json', parseSave('{broken')],
    ['not-object', parseSave('null')],
    ['missing-version', parseSave(JSON.stringify({ state: {} }))],
    ['version-too-new', parseSave(JSON.stringify({ version: SAVE_VERSION + 1, state: {} }))],
    ['no-migration', parseSave(v0, 1, {})],
    ['migration-failed', parseSave(v0, 1, { 0: throwing })],
    ['invalid-state', parseSave(JSON.stringify({ version: SAVE_VERSION, state: { seed: 1 } }))],
  ];

  it.each(cases)('reports %s', (code, result) => {
    expect(result.kind).toBe('corrupt');
    expect(result.kind === 'corrupt' && result.code).toBe(code);
  });

  it('keeps the exception type of a failing migration in the reason', () => {
    const result = parseSave(v0, 1, { 0: throwing });
    expect(result.kind === 'corrupt' && result.reason).toMatch(/TypeError: bad legacy field/);
  });

  it('accepts a valid save', () => {
    expect(parseSave(valid).kind).toBe('ok');
  });
});
