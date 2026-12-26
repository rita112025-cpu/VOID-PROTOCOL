import type { UnlockId } from '../data/runSetup';
import { mergeRun, type MergeResult } from './progressRuns';
import { PROGRESS_VERSION, parseProgress, validateRun, type ProgressEnvelope, type RunRecord } from './ProgressSchema';
import type { StorageLike } from './SaveSystem';
import { newUnlocks } from './unlocks';

/** The only key this module owns, besides its own `:backup:` copies. */
export const PROGRESS_KEY = 'void-protocol:progress';

export type ProgressLoad =
  | { kind: 'empty' }
  | { kind: 'ok'; runs: RunRecord[]; unlocked: UnlockId[] }
  /** Reported only; the raw data stays until a write has backed it up. */
  | { kind: 'corrupt'; reason: string }
  | { kind: 'too-new'; version: number }
  | { kind: 'unavailable'; reason: string };

export interface ProgressFailure {
  ok: false;
  error: 'invalid-run' | 'too-new' | 'read-failed' | 'backup-failed' | 'write-failed';
  detail: string;
}

/**
 * `backupKey` is set when a corrupt record was backed up before being replaced;
 * `unlocked` is present only when this run unlocked something, and lists just that.
 */
export type RecordResult =
  | { ok: true; change: MergeResult['change']; backupKey: string | null; unlocked?: UnlockId[] }
  | ProgressFailure;
export type ClearResult = { ok: true; backupKey: string | null } | ProgressFailure;

export interface ProgressStore {
  load(): ProgressLoad;
  record(run: RunRecord): RecordResult;
  clear(): ClearResult;
}

export interface ProgressStoreOptions {
  storage: StorageLike;
  /** Clock for timestamps; injected so logic never reads the system time itself. */
  now: () => number;
}

function errorText(error: unknown): string {
  return error instanceof Error ? `${error.name}: ${error.message}` : String(error);
}

/** The cross-run record (docs/PHASE5_PLAN.md 2): kept apart from the in-run saves and from GameState. */
export function createProgressStore({ storage, now }: ProgressStoreOptions): ProgressStore {
  const load = (): ProgressLoad => {
    let raw: string | null;
    try {
      raw = storage.getItem(PROGRESS_KEY);
    } catch (error) {
      return { kind: 'unavailable', reason: errorText(error) };
    }
    return raw === null ? { kind: 'empty' } : parseProgress(raw);
  };

  /** Copies the stored text to a fresh key and reads it back; returns that key, or throws. */
  const backupCurrent = (): string => {
    const raw = storage.getItem(PROGRESS_KEY);
    if (raw === null) throw new Error('nothing to back up');
    const base = `${PROGRESS_KEY}:backup:${now()}`;
    let key = base;
    for (let n = 1; storage.getItem(key) !== null; n++) key = `${base}:${n}`;
    storage.setItem(key, raw);
    if (storage.getItem(key) !== raw) throw new Error('backup read-back mismatch');
    return key;
  };

  /** What may be replaced: the current runs, with a corrupt record backed up first. */
  const prepareWrite = (): { ok: true; runs: RunRecord[]; unlocked: UnlockId[]; backupKey: string | null } | ProgressFailure => {
    const current = load();
    switch (current.kind) {
      case 'unavailable':
        return { ok: false, error: 'read-failed', detail: current.reason };
      case 'too-new':
        return { ok: false, error: 'too-new', detail: `record version ${current.version} is newer than supported ${PROGRESS_VERSION}` };
      case 'corrupt':
        try {
          return { ok: true, runs: [], unlocked: [], backupKey: backupCurrent() };
        } catch (error) {
          return { ok: false, error: 'backup-failed', detail: errorText(error) };
        }
      case 'empty':
        return { ok: true, runs: [], unlocked: [], backupKey: null };
      case 'ok':
        return { ok: true, runs: current.runs, unlocked: current.unlocked, backupKey: null };
    }
  };

  const write = (runs: RunRecord[], unlocked: UnlockId[]): ProgressFailure | null => {
    const envelope: ProgressEnvelope = { version: PROGRESS_VERSION, savedAt: now(), runs, unlocked };
    try {
      storage.setItem(PROGRESS_KEY, JSON.stringify(envelope));
      return null;
    } catch (error) {
      return { ok: false, error: 'write-failed', detail: errorText(error) };
    }
  };

  return {
    /** Read-only: safe to call any number of times, including twice under React StrictMode. */
    load,

    /** Re-reads the record right before writing, so runs added by another tab are kept. */
    record(run) {
      // A bad record would make the whole history unreadable next time.
      const problem = validateRun(run);
      if (problem !== null) return { ok: false, error: 'invalid-run', detail: problem };
      const prepared = prepareWrite();
      if (!prepared.ok) return prepared;
      const { runs, change } = mergeRun(prepared.runs, run);
      if (change === 'unchanged') return { ok: true, change, backupKey: prepared.backupKey };
      const unlocked = newUnlocks(runs, prepared.unlocked);
      const failure = write(runs, [...prepared.unlocked, ...unlocked]);
      if (failure !== null) return failure;
      return { ok: true, change, backupKey: prepared.backupKey, ...(unlocked.length === 0 ? {} : { unlocked }) };
    },

    /** Removes every run but keeps what they unlocked; touches no other key, and backs a corrupt record up first. */
    clear() {
      const prepared = prepareWrite();
      if (!prepared.ok) return prepared;
      return write([], prepared.unlocked) ?? { ok: true, backupKey: prepared.backupKey };
    },
  };
}
