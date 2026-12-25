import { describe, expect, it } from 'vitest';
import { saveManually } from '../src/components/manualSave';
import { applyAction, startRun } from '../src/core/GameEngine';
import { newRunId } from '../src/platform/runId';
import { autosaveOnChange } from '../src/systems/Autosave';
import { SAVE_VERSION, createSaveSystem, savesForRun, slotKey, type SaveSlot } from '../src/systems/SaveSystem';
import saveV1Raw from './fixtures/save-v1.json?raw';
import saveV2Raw from './fixtures/save-v2.json?raw';
import saveV3Raw from './fixtures/save-v3.json?raw';
import saveV4Raw from './fixtures/save-v4.json?raw';

const state = startRun('envelope');
const next = applyAction(state, { type: 'endTurn' });

function setup(raw?: string) {
  const data = new Map<string, string>(raw === undefined ? [] : [[slotKey('auto'), raw]]);
  const saves = createSaveSystem({
    storage: { getItem: (key) => data.get(key) ?? null, setItem: (key, value) => void data.set(key, value) },
    now: () => 7,
  });
  return { data, saves };
}

describe('the run id in the save envelope', () => {
  it('goes into the auto and the manual save, and comes back the same from both', () => {
    const { saves } = setup();
    const run = { id: 'run-a' };
    const runSaves = savesForRun(saves, run);
    autosaveOnChange(runSaves, state, next);
    saveManually(runSaves, next);
    for (const slot of ['auto', 'manual'] as SaveSlot[]) {
      expect(saves.load(slot), slot).toStrictEqual({ kind: 'ok', state: next, savedAt: 7, migratedFrom: null, run });
    }
  });

  it('sits beside the state, not in it, and the save stays version 4', () => {
    const { saves, data } = setup();
    saves.save('auto', state, { id: 'run-a' });
    const envelope = JSON.parse(data.get(slotKey('auto'))!) as { state: object };
    expect(SAVE_VERSION).toBe(4);
    expect(envelope).toStrictEqual({ version: 4, savedAt: 7, state: JSON.parse(JSON.stringify(state)), run: { id: 'run-a' } });
    expect(envelope.state).not.toHaveProperty('run');
  });

  it('a save without one has no run key at all, written or read', () => {
    const { saves, data } = setup();
    saves.save('auto', state);
    expect(Object.keys(JSON.parse(data.get(slotKey('auto'))!) as object)).toEqual(['version', 'savedAt', 'state']);
    expect(saves.load('auto')).toStrictEqual({ kind: 'ok', state, savedAt: 7, migratedFrom: null });
  });

  it.each([null, 'run-a', 5, [], {}, { id: '' }, { id: 5 }, { id: null }])('run = %j counts as none; the save stays playable', (run) => {
    const { saves } = setup(JSON.stringify({ version: 4, savedAt: 7, state, run }));
    expect(saves.load('auto')).toStrictEqual({ kind: 'ok', state, savedAt: 7, migratedFrom: null });
  });

  it.each([
    [1, saveV1Raw],
    [2, saveV2Raw],
    [3, saveV3Raw],
    [4, saveV4Raw],
  ])('the recorded v%i save still loads, without a run', (version, raw) => {
    const loaded = setup(raw).saves.load('auto');
    expect(loaded).toMatchObject({ kind: 'ok', migratedFrom: version === 4 ? null : version });
    expect(loaded).not.toHaveProperty('run');
  });
});

describe('newRunId', () => {
  it('is 32 hex digits and different every time', () => {
    const ids = Array.from({ length: 200 }, newRunId);
    for (const id of ids) expect(id).toMatch(/^[0-9a-f]{32}$/);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
