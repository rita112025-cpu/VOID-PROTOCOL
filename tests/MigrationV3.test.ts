import { describe, expect, it } from 'vitest';
import migrationsSource from '../src/systems/migrations.ts?raw';
import { migrateV2ToV3, MIGRATIONS } from '../src/systems/migrations';
import { isGameState } from '../src/systems/SaveSchema';
import { SAVE_VERSION, createSaveSystem, parseSave, slotKey, type StorageLike } from '../src/systems/SaveSystem';
import saveV1Raw from './fixtures/save-v1.json?raw';
import saveV2Raw from './fixtures/save-v2.json?raw';

class MemoryStorage implements StorageLike {
  readonly data = new Map<string, string>();
  failBackups = false;

  getItem(key: string): string | null {
    return this.data.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    if (this.failBackups && key.includes(':backup:')) throw new DOMException('quota exceeded', 'QuotaExceededError');
    this.data.set(key, value);
  }

  backups(): Array<[string, string]> {
    return [...this.data.entries()].filter(([key]) => key.includes(':backup:'));
  }
}

function setup() {
  const storage = new MemoryStorage();
  let t = 1_000;
  const saves = createSaveSystem({ storage, now: () => t++ });
  return { storage, saves };
}

type Envelope = { version: number; savedAt: number; state: Record<string, unknown> & { player: Record<string, unknown> } };
const v2Envelope = JSON.parse(saveV2Raw) as Envelope;
const v1Envelope = JSON.parse(saveV1Raw) as Envelope;

const PHASE3_PLAYER_FIELDS = ['equipment', 'inventory', 'skills', 'skillPicks', 'skillOffer', 'effects', 'itemUsesLeft'];
const PHASE3_STATE_FIELDS = ['groundItems', 'nextItemId', 'lostReason'];
// Phase 4 (docs/PHASE4_PLAN.md section 11 item 3): a v2 save now also passes v3 → v4, which adds these.
const PHASE4_STATE_FIELDS = ['events', 'pendingEvent', 'boss', 'bossEncounter'];

/** The recorded v2 save with the run turned into a lost one: only status and hp are changed. */
function lostV2Raw(): string {
  const copy = structuredClone(v2Envelope) as Envelope & { state: { status: string; player: { stats: { hp: number } } } };
  copy.state.status = 'lost';
  copy.state.player.stats.hp = 0;
  return JSON.stringify(copy);
}

describe('v2 → v3 migration of the recorded fixture', () => {
  // Requirement change (Phase 4, section 11 item 3): the save format is now version 4. Was: 'is 3' / toBe(3).
  it('the save version is 4 and a v2 file is older than it', () => {
    expect(SAVE_VERSION).toBe(4);
    expect(v2Envelope.version).toBe(2);
  });

  it('loads as ok, reports migratedFrom 2 and adds exactly the Phase 3 defaults', () => {
    const parsed = parseSave(saveV2Raw);
    expect(parsed.kind).toBe('ok');
    if (parsed.kind !== 'ok') return;
    expect(parsed.migratedFrom).toBe(2);
    expect(parsed.savedAt).toBe(v2Envelope.savedAt);
    const { state } = parsed;
    expect(state.groundItems).toEqual([]);
    expect(state.nextItemId).toBe(1);
    expect(state.lostReason).toBeNull();
    expect(state.player.equipment).toEqual({ weapon: null, armor: null, chip: null });
    expect(state.player.inventory).toEqual([]);
    expect(state.player.skills).toEqual([]);
    expect(state.player.skillPicks).toBe(0);
    expect(state.player.skillOffer).toBeNull();
    expect(state.player.effects).toEqual([]);
    expect(state.player.itemUsesLeft).toBe(1);
  });

  it('keeps everything else exactly as the v2 file held it, including level and experience', () => {
    const parsed = parseSave(saveV2Raw);
    if (parsed.kind !== 'ok') throw new Error('fixture must load');
    const rest: Record<string, unknown> = { ...parsed.state };
    for (const key of PHASE3_STATE_FIELDS) delete rest[key];
    // Requirement change (Phase 4, section 11 item 3): also strips the Phase 4 fields and each enemy's
    // `summoned` (all false after the migration); every other field must still equal the v2 file.
    for (const key of PHASE4_STATE_FIELDS) delete rest[key];
    rest.enemies = parsed.state.enemies.map(({ summoned: _summoned, ...enemy }) => enemy);
    const player: Record<string, unknown> = { ...parsed.state.player };
    for (const key of PHASE3_PLAYER_FIELDS) delete player[key];
    expect({ ...rest, player }).toEqual(v2Envelope.state);
    expect(isGameState(parsed.state)).toBe(true);
  });

  it('a playing save migrates with lostReason null and stays resumable (status playing)', () => {
    const parsed = parseSave(saveV2Raw);
    if (parsed.kind !== 'ok') throw new Error('fixture must load');
    expect(parsed.state.status).toBe('playing');
    expect(parsed.state.lostReason).toBeNull();
  });

  it("a lost v2 save (the recorded one with status 'lost' and 0 HP) migrates to lostReason 'enemy' and is valid", () => {
    const parsed = parseSave(lostV2Raw());
    expect(parsed.kind).toBe('ok');
    if (parsed.kind !== 'ok') return;
    expect(parsed.migratedFrom).toBe(2);
    expect(parsed.state.status).toBe('lost');
    expect(parsed.state.lostReason).toBe('enemy');
    expect(parsed.state.player.stats.hp).toBe(0);
    expect(isGameState(parsed.state)).toBe(true);
  });

  it('a lost save is not offered as "continue": the main menu resumes only status playing', () => {
    // MainMenu.resumable() is `result.kind === 'ok' && result.state.status === 'playing'`.
    // It is not exported, so this checks the status it keys on for a loaded lost save.
    const { storage, saves } = setup();
    storage.data.set(slotKey('auto'), lostV2Raw());
    const loaded = saves.load('auto');
    expect(loaded.kind === 'ok' && loaded.state.status).toBe('lost');
  });
});

describe('v2 → v3 migration and backups', () => {
  it('is read-only: loading twice writes nothing', () => {
    const { storage, saves } = setup();
    storage.data.set(slotKey('auto'), saveV2Raw);
    const before = new Map(storage.data);
    saves.load('auto');
    saves.load('auto');
    expect(storage.data).toEqual(before);
  });

  // Requirement change (Phase 4, section 11 item 3): the overwrite is written as version 4. Was: 'version 3' / toBe(3).
  it('backs up the original v2 text verbatim before its first overwrite, then writes version 4', () => {
    const { storage, saves } = setup();
    storage.data.set(slotKey('auto'), saveV2Raw);
    const loaded = saves.load('auto');
    if (loaded.kind !== 'ok') throw new Error('fixture must load');

    const result = saves.save('auto', loaded.state);
    expect(result.ok && result.backupReason).toBe('migrated');
    expect(storage.backups()).toHaveLength(1);
    expect(storage.data.get((result as { backupKey: string }).backupKey)).toBe(saveV2Raw);
    expect(JSON.parse(storage.data.get(slotKey('auto'))!).version).toBe(4);

    // A second save finds a current save and adds no backup.
    expect(saves.save('auto', loaded.state)).toEqual({ ok: true, backupKey: null });
    expect(storage.backups()).toHaveLength(1);
  });

  it('refuses to overwrite when the backup cannot be written, leaving the v2 text untouched', () => {
    const { storage, saves } = setup();
    storage.data.set(slotKey('auto'), saveV2Raw);
    const loaded = saves.load('auto');
    if (loaded.kind !== 'ok') throw new Error('fixture must load');
    storage.failBackups = true;

    const result = saves.save('auto', loaded.state);
    expect(!result.ok && result.error).toBe('backup-failed');
    expect(storage.data.get(slotKey('auto'))).toBe(saveV2Raw);
  });

  it('a throwing v2 migration is migration-failed, writes nothing, and the original survives a later save', () => {
    const storage = new MemoryStorage();
    const throwing = () => {
      throw new TypeError('cannot upgrade');
    };
    const saves = createSaveSystem({ storage, now: () => 9, migrations: { ...MIGRATIONS, 2: throwing } });
    storage.data.set(slotKey('auto'), saveV2Raw);
    const before = new Map(storage.data);
    const loaded = saves.load('auto');
    expect(loaded.kind === 'corrupt' && loaded.code).toBe('migration-failed');
    expect(loaded.kind === 'corrupt' && loaded.reason).toMatch(/version 2 failed/);
    expect(storage.data).toEqual(before);
  });
});

describe('v1 → v2 → v3 chain', () => {
  it('upgrades the recorded v1 save through both steps and reports migratedFrom 1', () => {
    const parsed = parseSave(saveV1Raw);
    expect(parsed.kind).toBe('ok');
    if (parsed.kind !== 'ok') return;
    expect(parsed.migratedFrom).toBe(1);
    expect(parsed.state.enemies).toEqual([]);
    expect(parsed.state.player.attacksLeft).toBe(1);
    expect(parsed.state.groundItems).toEqual([]);
    expect(parsed.state.nextItemId).toBe(1);
    expect(parsed.state.lostReason).toBeNull();
    expect(parsed.state.player.itemUsesLeft).toBe(1);
    expect(isGameState(parsed.state)).toBe(true);
  });

  it('backs up the original v1 text verbatim on the first overwrite', () => {
    const { storage, saves } = setup();
    storage.data.set(slotKey('manual'), saveV1Raw);
    const loaded = saves.load('manual');
    if (loaded.kind !== 'ok') throw new Error('fixture must load');
    const result = saves.save('manual', loaded.state);
    expect(result.ok && result.backupReason).toBe('migrated');
    expect(storage.data.get((result as { backupKey: string }).backupKey)).toBe(saveV1Raw);
    // Requirement change (Phase 4, section 11 item 3): the current format is version 4. Was: toBe(3).
    expect(JSON.parse(storage.data.get(slotKey('manual'))!).version).toBe(4);
    expect(v1Envelope.version).toBe(1);
  });

  it('the chain stops at the first failing step: a v1 save with no player is migration-failed at version 1', () => {
    const raw = JSON.stringify({ version: 1, savedAt: 1, state: { seed: 'x' } });
    const parsed = parseSave(raw);
    expect(parsed.kind === 'corrupt' && parsed.code).toBe('migration-failed');
    expect(parsed.kind === 'corrupt' && parsed.reason).toMatch(/version 1 failed/);
  });
});

describe('migrateV2ToV3 on its own', () => {
  it('rejects states it cannot upgrade', () => {
    expect(() => migrateV2ToV3(null)).toThrow(TypeError);
    expect(() => migrateV2ToV3([])).toThrow(TypeError);
    expect(() => migrateV2ToV3('state')).toThrow(TypeError);
    expect(() => migrateV2ToV3({ seed: 'x' })).toThrow(TypeError);
    expect(() => migrateV2ToV3({ player: 5 })).toThrow(TypeError);
    expect(() => migrateV2ToV3({ player: [] })).toThrow(TypeError);
  });

  it('does not mutate the state it is given', () => {
    const input = structuredClone(v2Envelope.state);
    const snapshot = structuredClone(input);
    migrateV2ToV3(input);
    expect(input).toEqual(snapshot);
  });

  it('gives each upgraded save its own arrays and objects (no shared references between saves)', () => {
    const a = migrateV2ToV3(structuredClone(v2Envelope.state)) as { groundItems: unknown[]; player: { inventory: unknown[] } };
    const b = migrateV2ToV3(structuredClone(v2Envelope.state)) as { groundItems: unknown[]; player: { inventory: unknown[] } };
    expect(a.groundItems).not.toBe(b.groundItems);
    expect(a.player.inventory).not.toBe(b.player.inventory);
  });

  it("only a status of exactly 'lost' becomes lostReason 'enemy'", () => {
    const base = structuredClone(v2Envelope.state);
    for (const status of ['playing', 'won', 'anything']) {
      expect((migrateV2ToV3({ ...base, status }) as { lostReason: unknown }).lostReason, status).toBeNull();
    }
    expect((migrateV2ToV3({ ...base, status: 'lost' }) as { lostReason: unknown }).lostReason).toBe('enemy');
  });
});

/** Relative imports in `source` that are not type-only (those vanish at compile time and cannot change a migration). */
function runtimeRelativeImports(source: string): string[] {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  const found: string[] = [];
  const statement = /^\s*import\s+(?!type\b)([^;]*?)['"](\.[^'"]*)['"]/gm;
  // Also matches a bare side-effect import (`import '../x'`), where the clause before the path is empty.
  for (const match of code.matchAll(statement)) found.push(match[2] as string);
  return found;
}

describe('migrations.ts keeps its defaults as literal values', () => {
  it('detects a runtime import but lets a type-only import through (guards the checker itself)', () => {
    expect(runtimeRelativeImports("import { X } from '../data/items';")).toEqual(['../data/items']);
    expect(runtimeRelativeImports("import X from '../entities/Player';")).toEqual(['../entities/Player']);
    expect(runtimeRelativeImports("import { X, type Y } from '../data/items';")).toEqual(['../data/items']);
    expect(runtimeRelativeImports("import '../data/items';")).toEqual(['../data/items']);
    expect(runtimeRelativeImports("import type { X } from '../data/items';")).toEqual([]);
    expect(runtimeRelativeImports("// import { X } from '../data/items';")).toEqual([]);
    expect(runtimeRelativeImports("/* import { X } from '../data/items'; */ const a = 1;")).toEqual([]);
  });

  it('src/systems/migrations.ts has no runtime imports from other project files', () => {
    expect(runtimeRelativeImports(migrationsSource)).toEqual([]);
  });
});
