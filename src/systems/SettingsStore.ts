import type { StorageLike } from './SaveSystem';

/** Apart from the progress record, so clearing one never touches the other. */
export const SETTINGS_KEY = 'void-protocol:settings';
export const SETTINGS_VERSION = 1;

export interface Settings {
  muted: boolean;
}

const DEFAULTS: Readonly<Settings> = { muted: false };

export interface SettingsStore {
  /** The stored settings; the defaults when there are none or they cannot be read. */
  load(): Settings;
  /** False when they could not be stored; they then last until the page is reloaded. */
  save(settings: Settings): boolean;
}

export function createSettingsStore(storage: StorageLike): SettingsStore {
  /** What is stored, or null when it is missing or not an object. Throws when storage is denied. */
  const read = (): { version?: unknown; muted?: unknown } | null => {
    const raw = storage.getItem(SETTINGS_KEY);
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
        if (stored?.version !== SETTINGS_VERSION || typeof stored.muted !== 'boolean') return { ...DEFAULTS };
        return { muted: stored.muted };
      } catch {
        return { ...DEFAULTS };
      }
    },

    save({ muted }) {
      try {
        const version = read()?.version;
        // Written by a newer version of the game: leave it for that version.
        if (typeof version === 'number' && version > SETTINGS_VERSION) return false;
        storage.setItem(SETTINGS_KEY, JSON.stringify({ version: SETTINGS_VERSION, muted }));
        return true;
      } catch {
        return false;
      }
    },
  };
}
