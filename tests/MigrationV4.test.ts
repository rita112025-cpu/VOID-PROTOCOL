import { describe, expect, it } from 'vitest';
import { MIGRATIONS, migrateV3ToV4 } from '../src/systems/migrations';
import { isGameState } from '../src/systems/SaveSchema';
import { SAVE_VERSION, createSaveSystem, parseSave, slotKey, type StorageLike } from '../src/systems/SaveSystem';
import saveV1Raw from './fixtures/save-v1.json?raw';
import saveV2Raw from './fixtures/save-v2.json?raw';
import saveV3Raw from './fixtures/save-v3.json?raw';

/** v3 → v4 (Phase 4, docs/PHASE4_PLAN.md 7.2) on the recorded v3 save (tests/fixtures/README.md). */

class MemoryStorage implements StorageLike {
  readonly data = new Map<string, string>();

  getItem(key: string): string | null {
    return this.data.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.data.set(key, value);
  }

  backups(): Array<[string, string]> {
    return [...this.data.entries()].filter(([key]) => key.includes(':backup:'));
  }
}

function setup() {
  const storage = new MemoryStorage();
  let t = 1_000;
  return { storage, saves: createSaveSystem({ storage, now: () => t++ }) };
}

type Envelope = { version: number; savedAt: number; state: Record<string, unknown> & { enemies: Array<Record<string, unknown>> } };
const v3Envelope = JSON.parse(saveV3Raw) as Envelope;

/** The recorded v3 save with only `floorBossDefeated` switched on. */
function bossBeatenV3Raw(): string {
  const copy = structuredClone(v3Envelope);
  copy.state.floorBossDefeated = true;
  return JSON.stringify(copy);
}

const PHASE4_STATE_FIELDS = ['events', 'pendingEvent', 'boss', 'bossEncounter'];

describe('v3 → v4 migration of the recorded fixture', () => {
  it('the save version is 4 and the fixture is a v3 file', () => {
    expect(SAVE_VERSION).toBe(4);
    expect(v3Envelope.version).toBe(3);
  });

  it("loads as ok, reports migratedFrom 3 and adds the Phase 4 defaults: no events, boss 'pending'", () => {
    const parsed = parseSave(saveV3Raw);
    expect(parsed.kind).toBe('ok');
    if (parsed.kind !== 'ok') return;
    expect(parsed.migratedFrom).toBe(3);
    expect(parsed.savedAt).toBe(v3Envelope.savedAt);
    const { state } = parsed;
    expect(state.events).toEqual([]);
    expect(state.pendingEvent).toBeNull();
    expect(state.boss).toBeNull();
    expect(state.bossEncounter).toBe('pending');
    expect(state.enemies.length).toBeGreaterThan(0);
    for (const enemy of state.enemies) expect(enemy.summoned).toBe(false);
  });

  it('keeps everything else exactly as the v3 file held it, including the pending skill offer', () => {
    const parsed = parseSave(saveV3Raw);
    if (parsed.kind !== 'ok') throw new Error('fixture must load');
    const rest: Record<string, unknown> = { ...parsed.state };
    for (const key of PHASE4_STATE_FIELDS) delete rest[key];
    rest.enemies = parsed.state.enemies.map(({ summoned: _summoned, ...enemy }) => enemy);
    expect(rest).toEqual(v3Envelope.state);
    expect(parsed.state.player.skillOffer).not.toBeNull();
    expect(isGameState(parsed.state)).toBe(true);
  });

  it("a v3 save whose boss is already beaten migrates to 'defeated', not 'pending'", () => {
    const parsed = parseSave(bossBeatenV3Raw());
    expect(parsed.kind).toBe('ok');
    if (parsed.kind !== 'ok') return;
    expect(parsed.state.floorBossDefeated).toBe(true);
    expect(parsed.state.bossEncounter).toBe('defeated');
    expect(parsed.state.boss).toBeNull();
  });

  it('a v3 floor gets no events and no Guardian (13.14): only the boss is deferred', () => {
    const parsed = parseSave(saveV3Raw);
    if (parsed.kind !== 'ok') throw new Error('fixture must load');
    expect(parsed.state.events).toEqual([]);
    expect(parsed.state.enemies.some((e) => e.kind === 'guardian' || e.kind === 'overseer')).toBe(false);
  });
});

describe('v3 → v4 migration and backups', () => {
  it('is read-only: loading twice writes nothing', () => {
    const { storage, saves } = setup();
    storage.data.set(slotKey('auto'), saveV3Raw);
    const before = new Map(storage.data);
    saves.load('auto');
    saves.load('auto');
    expect(storage.data).toEqual(before);
  });

  it('backs up the original v3 text verbatim before its first overwrite, then writes version 4', () => {
    const { storage, saves } = setup();
    storage.data.set(slotKey('auto'), saveV3Raw);
    const loaded = saves.load('auto');
    if (loaded.kind !== 'ok') throw new Error('fixture must load');

    const result = saves.save('auto', loaded.state);
    expect(result.ok && result.backupReason).toBe('migrated');
    expect(storage.backups()).toHaveLength(1);
    expect(storage.data.get((result as { backupKey: string }).backupKey)).toBe(saveV3Raw);
    expect(JSON.parse(storage.data.get(slotKey('auto'))!).version).toBe(4);

    expect(saves.save('auto', loaded.state)).toEqual({ ok: true, backupKey: null });
    expect(storage.backups()).toHaveLength(1);
  });

  it('a throwing v3 migration is migration-failed and writes nothing', () => {
    const storage = new MemoryStorage();
    const throwing = () => {
      throw new TypeError('cannot upgrade');
    };
    const saves = createSaveSystem({ storage, now: () => 9, migrations: { ...MIGRATIONS, 3: throwing } });
    storage.data.set(slotKey('auto'), saveV3Raw);
    const before = new Map(storage.data);
    const loaded = saves.load('auto');
    expect(loaded.kind === 'corrupt' && loaded.code).toBe('migration-failed');
    expect(loaded.kind === 'corrupt' && loaded.reason).toMatch(/version 3 failed/);
    expect(storage.data).toEqual(before);
  });
});

describe('migrateV3ToV4 on its own', () => {
  it('never mutates its input', () => {
    const input = structuredClone(v3Envelope.state);
    const copy = structuredClone(input);
    migrateV3ToV4(input);
    expect(input).toEqual(copy);
  });

  it('throws a TypeError on a state that is not an object or has no player', () => {
    expect(() => migrateV3ToV4(null)).toThrow(TypeError);
    expect(() => migrateV3ToV4([])).toThrow(TypeError);
    expect(() => migrateV3ToV4({ seed: 'x' })).toThrow(TypeError);
  });

  it("uses literal defaults: 'pending' unless floorBossDefeated is exactly true", () => {
    const base = { player: {}, enemies: [] };
    expect(migrateV3ToV4({ ...base, floorBossDefeated: false })).toMatchObject({ bossEncounter: 'pending' });
    expect(migrateV3ToV4({ ...base, floorBossDefeated: true })).toMatchObject({ bossEncounter: 'defeated' });
    expect(migrateV3ToV4({ ...base, floorBossDefeated: 'true' })).toMatchObject({ bossEncounter: 'pending' });
  });
});

describe('v1 → v2 → v3 → v4 chain', () => {
  it.each([
    ['v1', saveV1Raw, 1],
    ['v2', saveV2Raw, 2],
  ] as const)('the recorded %s save upgrades through every step to a valid v4 state', (_name, raw, from) => {
    const parsed = parseSave(raw);
    expect(parsed.kind).toBe('ok');
    if (parsed.kind !== 'ok') return;
    expect(parsed.migratedFrom).toBe(from);
    expect(parsed.state.events).toEqual([]);
    expect(parsed.state.pendingEvent).toBeNull();
    expect(parsed.state.boss).toBeNull();
    expect(parsed.state.bossEncounter).toBe(parsed.state.floorBossDefeated ? 'defeated' : 'pending');
    for (const enemy of parsed.state.enemies) expect(enemy.summoned).toBe(false);
    expect(isGameState(parsed.state)).toBe(true);
  });

  it('backs up the original v1 text verbatim on the first overwrite and writes version 4', () => {
    const { storage, saves } = setup();
    storage.data.set(slotKey('manual'), saveV1Raw);
    const loaded = saves.load('manual');
    if (loaded.kind !== 'ok') throw new Error('fixture must load');
    const result = saves.save('manual', loaded.state);
    expect(result.ok && result.backupReason).toBe('migrated');
    expect(storage.data.get((result as { backupKey: string }).backupKey)).toBe(saveV1Raw);
    expect(JSON.parse(storage.data.get(slotKey('manual'))!).version).toBe(4);
  });
});
