import { describe, expect, it } from 'vitest';
import { opensHelpFirst, type TutorialSwitch } from '../src/components/tutorialSwitch';
import { createProgressStore } from '../src/systems/ProgressStore';
import { createSaveSystem, SAVE_VERSION, slotKey, type StorageLike } from '../src/systems/SaveSystem';
import { createSettingsStore, SETTINGS_KEY } from '../src/systems/SettingsStore';
import { afterRunEnded, createTutorialStore, defaultTutorial, TUTORIAL_KEY, type Tutorial } from '../src/systems/TutorialStore';
import saveV1Raw from './fixtures/save-v1.json?raw';
import saveV2Raw from './fixtures/save-v2.json?raw';
import saveV3Raw from './fixtures/save-v3.json?raw';
import saveV4Raw from './fixtures/save-v4.json?raw';

function memory(initial: Record<string, string> = {}): { storage: StorageLike; items: Map<string, string> } {
  const items = new Map(Object.entries(initial));
  return { items, storage: { getItem: (key) => items.get(key) ?? null, setItem: (key, value) => void items.set(key, value) } };
}
const noop = (): void => {};
const screen = ({ helpSeen, hints }: Tutorial): TutorialSwitch => ({ helpSeen, hintsOn: hints !== 'off', onHelpSeen: noop, onHintsChange: noop, onRunEnded: noop });

describe('createTutorialStore', () => {
  it('the first new game opens the help; once seen it stays closed after a reload', () => {
    const { storage } = memory();
    const first = createTutorialStore(storage).load() ?? defaultTutorial(0);
    expect(opensHelpFirst(screen(first))).toBe(true);
    expect(createTutorialStore(storage).save({ ...first, helpSeen: true })).toBe(true);
    const later = createTutorialStore(storage).load();
    expect(later).toEqual({ helpSeen: true, hints: 'first-run' });
    expect(opensHelpFirst(screen(later!))).toBe(false);
    expect(opensHelpFirst(undefined)).toBe(false);
  });

  it.each(['', '{', 'null', '[]', '7', '{"version":1}', '{"version":1,"helpSeen":true}', '{"version":1,"helpSeen":1,"hints":"on"}', '{"version":1,"helpSeen":true,"hints":"loud"}'])(
    'damaged data (%s) counts as nothing stored and can be replaced',
    (raw) => {
      const { storage } = memory({ [TUTORIAL_KEY]: raw });
      const store = createTutorialStore(storage);
      expect(store.load()).toBeNull();
      expect(store.save({ helpSeen: true, hints: 'on' })).toBe(true);
      expect(store.load()).toEqual({ helpSeen: true, hints: 'on' });
    },
  );

  it('data of a newer version is left as it is', () => {
    const raw = '{"version":2,"helpSeen":true,"hints":"on"}';
    const { storage, items } = memory({ [TUTORIAL_KEY]: raw });
    expect(createTutorialStore(storage).load()).toBeNull();
    expect(createTutorialStore(storage).save({ helpSeen: true, hints: 'off' })).toBe(false);
    expect(items.get(TUTORIAL_KEY)).toBe(raw);
  });

  it('denied or full storage is reported, not thrown', () => {
    const fail = (): never => {
      throw new Error('denied');
    };
    const denied = createTutorialStore({ getItem: fail, setItem: fail });
    expect(denied.load()).toBeNull();
    expect(denied.save({ helpSeen: true, hints: 'off' })).toBe(false);
    expect(createTutorialStore({ getItem: () => null, setItem: fail }).save({ helpSeen: true, hints: 'off' })).toBe(false);
  });
});

describe('the tutorial keeps to its own key', () => {
  it('muting does not wipe it, and it does not touch the mute setting', () => {
    const { storage, items } = memory();
    createTutorialStore(storage).save({ helpSeen: true, hints: 'off' });
    createSettingsStore(storage).save({ muted: true });
    expect(createTutorialStore(storage).load()).toEqual({ helpSeen: true, hints: 'off' });
    const settings = items.get(SETTINGS_KEY);
    createTutorialStore(storage).save({ helpSeen: true, hints: 'on' });
    expect(items.get(SETTINGS_KEY)).toBe(settings);
  });

  it('clearing the records leaves it alone', () => {
    const { storage } = memory();
    createTutorialStore(storage).save({ helpSeen: true, hints: 'on' });
    expect(createProgressStore({ storage, now: () => 1 }).clear().ok).toBe(true);
    expect(createTutorialStore(storage).load()).toEqual({ helpSeen: true, hints: 'on' });
  });

  it.each([
    [1, saveV1Raw],
    [2, saveV2Raw],
    [3, saveV3Raw],
    [4, saveV4Raw],
  ])('a v%i save still loads next to it, and the save itself is not rewritten', (_version, raw) => {
    const { storage, items } = memory({ [slotKey('auto')]: raw });
    createTutorialStore(storage).save({ helpSeen: true, hints: 'on' });
    expect(createSaveSystem({ storage, now: () => 1 }).load('auto').kind).toBe('ok');
    expect(items.get(slotKey('auto'))).toBe(raw);
    expect(SAVE_VERSION).toBe(4);
  });
});

describe('when hints show', () => {
  it('a new player gets them until the first run ends; a player with finished runs does not', () => {
    expect(defaultTutorial(0).hints).toBe('first-run');
    expect(defaultTutorial(3)).toEqual({ helpSeen: false, hints: 'off' });
    expect(afterRunEnded({ helpSeen: true, hints: 'first-run' })).toEqual({ helpSeen: true, hints: 'off' });
  });

  it.each(['on', 'off'] as const)('the player’s own choice (%s) outlives a run', (hints) => {
    expect(afterRunEnded({ helpSeen: true, hints })).toEqual({ helpSeen: true, hints });
  });
});
