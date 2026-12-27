import type { StorageLike } from './SaveSystem';

/**
 * A key of its own: the settings store writes back only what it knows, so
 * anything kept there would be lost when the sound is muted.
 */
export const TUTORIAL_KEY = 'void-protocol:tutorial';
export const TUTORIAL_VERSION = 1;

/** 'first-run' shows hints until the first run ends; 'on' and 'off' are what the player chose. */
export type HintMode = 'first-run' | 'on' | 'off';

export interface Tutorial {
  /** The help was closed at least once, so it no longer opens by itself. */
  helpSeen: boolean;
  hints: HintMode;
}

export interface TutorialStore {
  /** What was stored, or null when there is nothing or it cannot be read. */
  load(): Tutorial | null;
  /** False when it could not be stored; it then lasts until the page is reloaded. */
  save(tutorial: Readonly<Tutorial>): boolean;
}

/** For a player with nothing stored: someone who already finished a run gets no hints unless they ask. */
export function defaultTutorial(finishedRuns: number): Tutorial {
  return { helpSeen: false, hints: finishedRuns > 0 ? 'off' : 'first-run' };
}

/** The first run is over: hints that were only meant for it stop. A player's own choice stays. */
export function afterRunEnded(tutorial: Tutorial): Tutorial {
  return tutorial.hints === 'first-run' ? { ...tutorial, hints: 'off' } : tutorial;
}

function isHintMode(value: unknown): value is HintMode {
  return value === 'first-run' || value === 'on' || value === 'off';
}

export function createTutorialStore(storage: StorageLike): TutorialStore {
  /** What is stored, or null when it is missing or not an object. Throws when storage is denied. */
  const read = (): { version?: unknown; helpSeen?: unknown; hints?: unknown } | null => {
    const raw = storage.getItem(TUTORIAL_KEY);
    if (raw === null) return null;
    try {
      const value: unknown = JSON.parse(raw);
      return typeof value === 'object' && value !== null ? value : null;
    } catch {
      return null;
    }
  };

  return {
    load() {
      try {
        const stored = read();
        if (stored?.version !== TUTORIAL_VERSION || typeof stored.helpSeen !== 'boolean' || !isHintMode(stored.hints)) return null;
        return { helpSeen: stored.helpSeen, hints: stored.hints };
      } catch {
        return null;
      }
    },

    save({ helpSeen, hints }) {
      try {
        const version = read()?.version;
        // Written by a newer version of the game: leave it for that version.
        if (typeof version === 'number' && version > TUTORIAL_VERSION) return false;
        storage.setItem(TUTORIAL_KEY, JSON.stringify({ version: TUTORIAL_VERSION, helpSeen, hints }));
        return true;
      } catch {
        return false;
      }
    },
  };
}
