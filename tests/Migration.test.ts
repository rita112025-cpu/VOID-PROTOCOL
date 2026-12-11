import { describe, expect, it } from 'vitest';
import { createNewGame } from '../src/core/GameEngine';
import { ATTACKS_PER_TURN } from '../src/entities/Player';
import { migrateV1ToV2 } from '../src/systems/migrations';
import {
  SAVE_VERSION,
  createSaveSystem,
  parseSave,
  slotKey,
  type Migration,
  type StorageLike,
} from '../src/systems/SaveSystem';
import saveV1Raw from './fixtures/save-v1.json?raw';
import { stateWithEnemies } from './helpers/enemyStates';

class MemoryStorage implements StorageLike {
  readonly data = new Map<string, string>();
  failSetItem: ((key: string) => boolean) | null = null;

  getItem(key: string): string | null {
    return this.data.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    if (this.failSetItem?.(key)) throw new DOMException('quota exceeded', 'QuotaExceededError');
    this.data.set(key, value);
  }

  backups(): Array<[string, string]> {
    return [...this.data.entries()].filter(([key]) => key.includes(':backup:'));
  }
}

function setup(clock = 1_000) {
  const storage = new MemoryStorage();
  let t = clock;
  const saves = createSaveSystem({ storage, now: () => t++ });
  return { storage, saves };
}

const v1Envelope = JSON.parse(saveV1Raw) as { version: number; savedAt: number; state: Record<string, unknown> & { player: Record<string, unknown> } };

describe('save format version', () => {
  // Requirement change (Phase 3, docs/PHASE3_PLAN.md section 16 item 2): the save format is now version 3. Was: toBe(2).
  // Requirement change (Phase 4, docs/PHASE4_PLAN.md section 11 item 3): now version 4. Was: 'is 3' / toBe(3).
  it('is 4, and the recorded fixture is a version-1 save', () => {
    expect(SAVE_VERSION).toBe(4);
    expect(v1Envelope.version).toBe(1);
  });
});

describe('v1 → v2 migration of the recorded fixture', () => {
  it('loads as ok, reports migratedFrom 1 and adds exactly the Phase 2 fields', () => {
    const { storage, saves } = setup();
    storage.data.set(slotKey('manual'), saveV1Raw);

    const loaded = saves.load('manual');
    expect(loaded.kind).toBe('ok');
    if (loaded.kind !== 'ok') return;
    expect(loaded.migratedFrom).toBe(1);
    expect(loaded.savedAt).toBe(v1Envelope.savedAt);
    expect(loaded.state.enemies).toEqual([]);
    expect(loaded.state.nextEnemyId).toBe(1);
    expect(loaded.state.player.attacksLeft).toBe(ATTACKS_PER_TURN);

    // Everything else is exactly what the v1 file held.
    // Requirement change (Phase 3, section 16 item 2): the comparison now also strips the Phase 3 fields
    // (groundItems, nextItemId, lostReason; player equipment, inventory, skills, skillPicks, skillOffer,
    // effects, itemUsesLeft). It still checks that every other field equals the v1 file.
    // Requirement change (Phase 4, section 11 item 3): also strips the Phase 4 fields (events, pendingEvent,
    // boss, bossEncounter); the enemy list is empty, so there is no enemy `summoned` to strip.
    const {
      enemies: _enemies,
      nextEnemyId: _next,
      groundItems: _g,
      nextItemId: _ni,
      lostReason: _lr,
      events: _ev,
      pendingEvent: _pe,
      boss: _bo,
      bossEncounter: _be,
      ...rest
    } = loaded.state;
    const {
      attacksLeft: _attacks,
      equipment: _eq,
      inventory: _inv,
      skills: _sk,
      skillPicks: _sp,
      skillOffer: _so,
      effects: _ef,
      itemUsesLeft: _iu,
      ...player
    } = rest.player;
    expect({ ...rest, player }).toEqual(v1Envelope.state);
  });

  it('is read-only: loading twice writes nothing', () => {
    const { storage, saves } = setup();
    storage.data.set(slotKey('auto'), saveV1Raw);
    const before = new Map(storage.data);
    saves.load('auto');
    saves.load('auto');
    expect(storage.data).toEqual(before);
  });

  it('backs up the original v1 text verbatim before its first overwrite', () => {
    const { storage, saves } = setup();
    storage.data.set(slotKey('auto'), saveV1Raw);
    const loaded = saves.load('auto');
    if (loaded.kind !== 'ok') throw new Error('fixture must load');
    expect(storage.backups()).toHaveLength(0);

    const result = saves.save('auto', loaded.state);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.backupReason).toBe('migrated');
    expect(storage.backups()).toHaveLength(1);
    expect(storage.data.get(result.backupKey!)).toBe(saveV1Raw);
    // Requirement change (Phase 3): the overwritten slot is written in the current format, version 3. Was: toBe(2).
    // Requirement change (Phase 4, section 11 item 3): the current format is version 4. Was: toBe(3).
    expect(JSON.parse(storage.data.get(slotKey('auto'))!).version).toBe(4);
  });

  it('does not back up again once the slot holds a current-version save', () => {
    const { storage, saves } = setup();
    storage.data.set(slotKey('auto'), saveV1Raw);
    const loaded = saves.load('auto');
    if (loaded.kind !== 'ok') throw new Error('fixture must load');
    saves.save('auto', loaded.state);

    const second = saves.save('auto', loaded.state);
    expect(second).toEqual({ ok: true, backupKey: null });
    expect('backupReason' in second).toBe(false);
    expect(storage.backups()).toHaveLength(1);
  });

  it('refuses to overwrite when the backup cannot be written, leaving the v1 text untouched', () => {
    const { storage, saves } = setup();
    storage.data.set(slotKey('auto'), saveV1Raw);
    const loaded = saves.load('auto');
    if (loaded.kind !== 'ok') throw new Error('fixture must load');
    storage.failSetItem = (key) => key.includes(':backup:');

    const result = saves.save('auto', loaded.state);
    expect(!result.ok && result.error).toBe('backup-failed');
    expect(storage.data.get(slotKey('auto'))).toBe(saveV1Raw);
    expect(storage.backups()).toHaveLength(0);
  });
});

describe('save results without a backup', () => {
  it('a plain save keeps the exact shape { ok: true, backupKey: null }', () => {
    const { saves } = setup();
    const result = saves.save('manual', createNewGame('plain'));
    expect(result).toEqual({ ok: true, backupKey: null });
    expect('backupReason' in result).toBe(false);
  });

  it("a corrupt slot is backed up with reason 'corrupt'", () => {
    const { storage, saves } = setup();
    storage.data.set(slotKey('manual'), '{broken');
    const result = saves.save('manual', createNewGame('corrupt'));
    expect(result.ok && result.backupReason).toBe('corrupt');
    expect(result.ok && storage.data.get(result.backupKey!)).toBe('{broken');
  });
});

describe('failing migrations', () => {
  const throwing: Migration = () => {
    throw new TypeError('cannot upgrade');
  };

  it('is reported as migration-failed, without writing, and the original survives a later save', () => {
    const storage = new MemoryStorage();
    const saves = createSaveSystem({ storage, now: () => 5, migrations: { 1: throwing } });
    storage.data.set(slotKey('auto'), saveV1Raw);
    const before = new Map(storage.data);

    const loaded = saves.load('auto');
    expect(loaded.kind === 'corrupt' && loaded.code).toBe('migration-failed');
    expect(loaded.kind === 'corrupt' && loaded.reason).toMatch(/TypeError: cannot upgrade/);
    expect(storage.data).toEqual(before);

    const saved = saves.save('auto', createNewGame('after-failure'));
    expect(saved.ok && saved.backupReason).toBe('corrupt');
    expect(saved.ok && storage.data.get(saved.backupKey!)).toBe(saveV1Raw);
  });

  it('migrateV1ToV2 rejects states it cannot upgrade', () => {
    expect(() => migrateV1ToV2(null)).toThrow(TypeError);
    expect(() => migrateV1ToV2([])).toThrow(TypeError);
    expect(() => migrateV1ToV2({ seed: 'x' })).toThrow(TypeError);
    expect(() => migrateV1ToV2({ player: 5 })).toThrow(TypeError);
  });

  it('a v1 save whose state is not an object is corrupt/migration-failed', () => {
    const raw = JSON.stringify({ version: 1, savedAt: 1, state: null });
    const parsed = parseSave(raw);
    expect(parsed.kind === 'corrupt' && parsed.code).toBe('migration-failed');
  });

  it('a v1 save that migrates but is otherwise broken is corrupt/invalid-state', () => {
    const broken = { ...v1Envelope, state: { ...v1Envelope.state, turn: 'five' } };
    const parsed = parseSave(JSON.stringify(broken));
    expect(parsed.kind === 'corrupt' && parsed.code).toBe('invalid-state');
  });

  it('does not mutate the state it is given', () => {
    const input = structuredClone(v1Envelope.state);
    const snapshot = structuredClone(input);
    migrateV1ToV2(input);
    expect(input).toEqual(snapshot);
  });
});

describe('version 2 round trip with enemies', () => {
  it('restores a state holding enemies exactly', () => {
    const { saves } = setup();
    const state = stateWithEnemies('round-trip', 4);
    const hurt = {
      ...state,
      enemies: state.enemies.map((e, i) => ({
        ...e,
        hp: Math.max(1, e.hp - i),
        aiState: i % 2 === 0 ? ('chase' as const) : ('idle' as const),
        lastSeen: i % 2 === 0 ? { ...state.player.position } : null,
        cooldownLeft: Math.min(e.cooldown, 1),
      })),
    };
    expect(saves.save('manual', hurt)).toEqual({ ok: true, backupKey: null });
    const loaded = saves.load('manual');
    expect(loaded.kind === 'ok' && loaded.state).toEqual(hurt);
    expect(loaded.kind === 'ok' && loaded.migratedFrom).toBeNull();
  });
});
