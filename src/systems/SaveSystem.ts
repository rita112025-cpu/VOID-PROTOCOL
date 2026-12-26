import type { GameState } from '../core/GameState';
import type { RunSetup } from '../data/runSetup';
import { MIGRATIONS, type Migration } from './migrations';
import { isDifficultyId, isPerkOrNull } from './RunSetup';
import { isGameState, validateGameState } from './SaveSchema';

export { MIGRATIONS, type Migration };

/**
 * Version 2 (Phase 2) added enemies; version 3 (Phase 3) added equipment, items,
 * skills and ground items. Older saves are upgraded by `migrations.ts`.
 */
export const SAVE_VERSION = 4;

export type SaveSlot = 'auto' | 'manual';

const KEY_PREFIX = 'void-protocol';

export function slotKey(slot: SaveSlot): string {
  return `${KEY_PREFIX}:save:${slot}`;
}

/** The subset of the Web Storage API the save system needs; injectable for tests. */
export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** What identifies a run across its saves; kept beside the state, never inside it (docs/PHASE5_PLAN.md 2.3). */
export interface RunInfo {
  id: string;
  /** Absent means the standard setup, as for every run started before setups existed. */
  setup?: RunSetup;
}

export interface SaveEnvelope {
  version: number;
  savedAt: number;
  state: GameState;
  /** Absent in saves of runs started before runs had an id. */
  run?: RunInfo;
}

/** Why a save could not be read; stable identifiers for diagnostics, independent of message wording. */
export type CorruptCode =
  | 'invalid-json'
  | 'not-object'
  | 'missing-version'
  | 'version-too-new'
  | 'no-migration'
  | 'migration-failed'
  | 'invalid-state';

export type LoadResult =
  | { kind: 'empty' }
  /** `run` is present only when the save holds a usable one (never `undefined` otherwise). */
  | { kind: 'ok'; state: GameState; savedAt: number; migratedFrom: number | null; run?: RunInfo }
  /** Reported only; load() never writes. The raw data stays until a save() backs it up. */
  | { kind: 'corrupt'; code: CorruptCode; reason: string }
  | { kind: 'unavailable'; reason: string };

type BackupResult = { ok: true; key: string } | { ok: false; error: string };

/** Why the previous contents of a slot were backed up before being overwritten. */
export type BackupReason = 'corrupt' | 'migrated';

export type SaveResult =
  /**
   * `backupKey` is set when the slot's previous contents were backed up before
   * overwriting. `backupReason` is present only in that case (never `null`/`undefined`
   * otherwise), so `{ ok: true, backupKey: null }` still matches a plain save.
   */
  | { ok: true; backupKey: string | null; backupReason?: BackupReason }
  | { ok: false; error: 'backup-failed' | 'write-failed' | 'read-failed'; detail: string };

export interface SaveSystemOptions {
  storage: StorageLike;
  /** Clock for timestamps; injected so logic never reads the system time itself. */
  now: () => number;
  version?: number;
  migrations?: Readonly<Record<number, Migration>>;
}

export interface SaveSystem {
  save(slot: SaveSlot, state: GameState, run?: RunInfo): SaveResult;
  load(slot: SaveSlot): LoadResult;
}

type ParseResult =
  | { kind: 'ok'; state: GameState; savedAt: number; migratedFrom: number | null; run?: RunInfo }
  | { kind: 'corrupt'; code: CorruptCode; reason: string };

function errorText(error: unknown): string {
  return error instanceof Error ? `${error.name}: ${error.message}` : String(error);
}

/** The envelope's run id, or null when it is missing or unusable: the save itself stays playable. */
function readRun(value: unknown): RunInfo | null {
  if (typeof value !== 'object' || value === null) return null;
  const { id, setup } = value as Partial<Record<keyof RunInfo, unknown>>;
  if (typeof id !== 'string' || id === '') return null;
  if (setup === undefined) return { id };
  // An unknown setup must not pass for a standard run: recording it as one could unlock things wrongly.
  if (typeof setup !== 'object' || setup === null) return null;
  const { difficulty, perk } = setup as Partial<Record<keyof RunSetup, unknown>>;
  return isDifficultyId(difficulty) && isPerkOrNull(perk) ? { id, setup: { difficulty, perk } } : null;
}

export function parseSave(
  raw: string,
  version: number = SAVE_VERSION,
  migrations: Readonly<Record<number, Migration>> = MIGRATIONS,
): ParseResult {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch (error) {
    return { kind: 'corrupt', code: 'invalid-json', reason: `not valid JSON (${errorText(error)})` };
  }
  if (typeof data !== 'object' || data === null) return { kind: 'corrupt', code: 'not-object', reason: 'save is not an object' };
  const envelope = data as Partial<Record<keyof SaveEnvelope, unknown>>;
  const fileVersion = envelope.version;
  if (typeof fileVersion !== 'number' || !Number.isInteger(fileVersion) || fileVersion < 0) {
    return { kind: 'corrupt', code: 'missing-version', reason: 'save version is missing' };
  }
  if (fileVersion > version) {
    return { kind: 'corrupt', code: 'version-too-new', reason: `save version ${fileVersion} is newer than supported ${version}` };
  }

  let state: unknown = envelope.state;
  for (let v = fileVersion; v < version; v++) {
    const migrate = migrations[v];
    if (!migrate) return { kind: 'corrupt', code: 'no-migration', reason: `no migration from version ${v}` };
    try {
      state = migrate(state);
    } catch (error) {
      return { kind: 'corrupt', code: 'migration-failed', reason: `migration from version ${v} failed (${errorText(error)})` };
    }
  }

  if (!isGameState(state)) {
    return { kind: 'corrupt', code: 'invalid-state', reason: `invalid state: ${validateGameState(state)}` };
  }
  const savedAt = typeof envelope.savedAt === 'number' ? envelope.savedAt : 0;
  const run = readRun(envelope.run);
  return {
    kind: 'ok',
    state,
    savedAt,
    migratedFrom: fileVersion === version ? null : fileVersion,
    ...(run === null ? {} : { run }),
  };
}

/** The same save system with `run` written into every save, so no caller can forget it. */
export function savesForRun(saves: SaveSystem, run: RunInfo | undefined): SaveSystem {
  return { load: saves.load, save: (slot, state) => saves.save(slot, state, run) };
}

export function createSaveSystem(options: SaveSystemOptions): SaveSystem {
  const { storage, now } = options;
  const version = options.version ?? SAVE_VERSION;
  const migrations = options.migrations ?? MIGRATIONS;

  /** First `${key}:backup:${time}[:n]` not yet in storage, so backups never overwrite each other. */
  const freshBackupKey = (key: string): string => {
    const base = `${key}:backup:${now()}`;
    let candidate = base;
    for (let n = 1; storage.getItem(candidate) !== null; n++) {
      candidate = `${base}:${n}`;
    }
    return candidate;
  };

  /**
   * Copies `raw` to a fresh backup key. Succeeds only if the write did not
   * throw AND reading it back returns exactly `raw`.
   */
  const backup = (key: string, raw: string): BackupResult => {
    try {
      const backupKey = freshBackupKey(key);
      storage.setItem(backupKey, raw);
      if (storage.getItem(backupKey) !== raw) {
        return { ok: false, error: 'backup read-back mismatch' };
      }
      return { ok: true, key: backupKey };
    } catch (error) {
      return { ok: false, error: errorText(error) };
    }
  };

  return {
    /** Read-only: safe to call any number of times, including twice under React StrictMode. */
    load(slot) {
      let raw: string | null;
      try {
        raw = storage.getItem(slotKey(slot));
      } catch (error) {
        return { kind: 'unavailable', reason: errorText(error) };
      }
      if (raw === null) return { kind: 'empty' };
      return parseSave(raw, version, migrations);
    },

    save(slot, state, run) {
      const key = slotKey(slot);
      let existing: string | null;
      try {
        existing = storage.getItem(key);
      } catch (error) {
        return { ok: false, error: 'read-failed', detail: errorText(error) };
      }
      // An unreadable save, or a readable one in an older format, is only overwritten
      // after a verified, verbatim backup of it exists.
      let backupKey: string | null = null;
      let backupReason: BackupReason | undefined;
      if (existing !== null) {
        const parsed = parseSave(existing, version, migrations);
        const reason: BackupReason | null =
          parsed.kind === 'corrupt' ? 'corrupt' : parsed.migratedFrom !== null ? 'migrated' : null;
        if (reason !== null) {
          const result = backup(key, existing);
          if (!result.ok) {
            return { ok: false, error: 'backup-failed', detail: result.error };
          }
          backupKey = result.key;
          backupReason = reason;
        }
      }
      const envelope: SaveEnvelope = { version, savedAt: now(), state, ...(run === undefined ? {} : { run }) };
      try {
        storage.setItem(key, JSON.stringify(envelope));
      } catch (error) {
        return { ok: false, error: 'write-failed', detail: errorText(error) };
      }
      return backupReason === undefined ? { ok: true, backupKey } : { ok: true, backupKey, backupReason };
    },
  };
}
