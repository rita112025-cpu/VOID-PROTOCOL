import { describe, expect, it } from 'vitest';
import { createProgressStore } from '../src/systems/ProgressStore';
import type { StorageLike } from '../src/systems/SaveSystem';
import { createSettingsStore, SETTINGS_KEY } from '../src/systems/SettingsStore';

function memory(initial: Record<string, string> = {}): { storage: StorageLike; items: Map<string, string> } {
  const items = new Map(Object.entries(initial));
  return { items, storage: { getItem: (key) => items.get(key) ?? null, setItem: (key, value) => void items.set(key, value) } };
}

describe('createSettingsStore', () => {
  it('sound is on until it was turned off, and the choice is kept', () => {
    const { storage, items } = memory({ other: 'x' });
    expect(createSettingsStore(storage).load()).toEqual({ muted: false });
    expect([...items.keys()]).toEqual(['other']);
    expect(createSettingsStore(storage).save({ muted: true })).toBe(true);
    expect(createSettingsStore(storage).load()).toEqual({ muted: true });
    expect(createSettingsStore(storage).save({ muted: false })).toBe(true);
    expect(createSettingsStore(storage).load()).toEqual({ muted: false });
    expect([...items.keys()]).toEqual(['other', SETTINGS_KEY]);
  });

  it.each(['', '{', 'null', '[]', '7', '{"version":1}', '{"version":1,"muted":"yes"}', '{"muted":true}'])('damaged settings (%s) give the default and can be replaced', (raw) => {
    const { storage } = memory({ [SETTINGS_KEY]: raw });
    const store = createSettingsStore(storage);
    expect(store.load()).toEqual({ muted: false });
    expect(store.save({ muted: true })).toBe(true);
    expect(store.load()).toEqual({ muted: true });
  });

  it('settings of a newer version are left as they are', () => {
    const raw = '{"version":2,"muted":true,"volume":3}';
    const { storage, items } = memory({ [SETTINGS_KEY]: raw });
    const store = createSettingsStore(storage);
    expect(store.load()).toEqual({ muted: false });
    expect(store.save({ muted: true })).toBe(false);
    expect(items.get(SETTINGS_KEY)).toBe(raw);
  });

  it('denied or full storage is reported, not thrown', () => {
    const fail = (): never => {
      throw new Error('denied');
    };
    const denied = createSettingsStore({ getItem: fail, setItem: fail });
    expect(denied.load()).toEqual({ muted: false });
    expect(denied.save({ muted: true })).toBe(false);
    expect(createSettingsStore({ getItem: () => null, setItem: fail }).save({ muted: true })).toBe(false);
  });

  it('clearing the records leaves the settings alone', () => {
    const { storage, items } = memory();
    createSettingsStore(storage).save({ muted: true });
    const stored = items.get(SETTINGS_KEY);
    expect(createProgressStore({ storage, now: () => 1 }).clear().ok).toBe(true);
    expect(items.get(SETTINGS_KEY)).toBe(stored);
  });
});
