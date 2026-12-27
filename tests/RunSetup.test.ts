import { describe, expect, it } from 'vitest';
import { runRecord } from '../src/components/runResult';
import { applyAction, startRun } from '../src/core/GameEngine';
import type { GameState } from '../src/core/GameState';
import { DIFFICULTY_DEFS, DIFFICULTY_IDS, PERK_DEFS, PERK_IDS, STANDARD_SETUP, type PerkId, type RunSetup } from '../src/data/runSetup';
import { BASE_PLAYER_STATS } from '../src/entities/Player';
import { applyRunSetup } from '../src/systems/RunSetup';
import { validateGameState } from '../src/systems/SaveSchema';
import { createSaveSystem, savesForRun, slotKey } from '../src/systems/SaveSystem';
import { decide } from './sim/bots';

const PERKS: ReadonlyArray<PerkId | null> = [null, ...PERK_IDS];
const ALL_SETUPS: RunSetup[] = DIFFICULTY_IDS.flatMap((difficulty) => PERKS.map((perk) => ({ difficulty, perk })));
const name = (setup: RunSetup) => `${setup.difficulty} / ${setup.perk ?? 'no perk'}`;
const start = startRun('setup');

function memory(raw?: string) {
  const data = new Map<string, string>(raw === undefined ? [] : [[slotKey('auto'), raw]]);
  return createSaveSystem({
    storage: { getItem: (key) => data.get(key) ?? null, setItem: (key, value) => void data.set(key, value) },
    now: () => 7,
  });
}

/** Freezes a state all the way down, so any mutation throws. */
function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null) for (const part of Object.values(Object.freeze(value))) deepFreeze(part);
  return value;
}

describe('applyRunSetup', () => {
  it('the standard setup returns the very same state', () => {
    expect(applyRunSetup(start, STANDARD_SETUP)).toBe(start);
  });

  it('the standard difficulty is the game as it was', () => {
    expect(DIFFICULTY_DEFS.standard).toMatchObject({ enemyHpMultiplier: 1, startingOxygen: BASE_PLAYER_STATS.oxygen });
  });

  it('scales every kind of starting enemy as worked out by hand', () => {
    const HP = {
      drone: [8, 10, 12],
      robot: [16, 20, 24],
      mutant: [10, 13, 15],
      hunter: [12, 15, 18],
      guardian: [25, 32, 38],
      overseer: [90, 113, 135],
    } as const;
    const seen = new Set<string>();
    for (let seed = 1; seed <= 30; seed++) {
      const state = startRun(String(seed));
      DIFFICULTY_IDS.forEach((difficulty, index) => {
        for (const enemy of applyRunSetup(state, { difficulty, perk: null }).enemies) {
          seen.add(enemy.kind);
          expect([enemy.hp, enemy.maxHp], `${enemy.kind} on ${difficulty}`).toEqual([HP[enemy.kind][index], HP[enemy.kind][index]]);
        }
      });
    }
    expect([...seen].sort()).toEqual(Object.keys(HP).sort());
  });

  it('difficulty lowers the starting oxygen but not its maximum', () => {
    const oxygen = DIFFICULTY_IDS.map((difficulty) => {
      const { stats } = applyRunSetup(start, { difficulty, perk: null }).player;
      return [stats.oxygen, stats.maxOxygen, stats.energy];
    });
    expect(oxygen).toEqual([[60, 60, 20], [50, 60, 20], [40, 60, 20]]);
  });

  it.each([
    ['repair-training', 'emergency-repair', 10],
    ['strike-training', 'power-strike', 10],
    ['pulse-training', 'pulse-wave', 15],
  ] as const)('%s starts with %s at level 1 and %i of 20 energy, and nothing else', (perk, skill, energy) => {
    const { player, ...rest } = applyRunSetup(start, { difficulty: 'standard', perk });
    const { player: before, ...restBefore } = start;
    expect(player).toEqual({ ...before, stats: { ...before.stats, energy }, skills: [{ id: skill, level: 1 }] });
    expect(rest).toEqual(restBefore);
  });

  it('perks only teach skills, never a permanent stat bonus', () => {
    for (const perk of PERK_IDS) expect(['emergency-repair', 'power-strike', 'pulse-wave']).toContain(PERK_DEFS[perk].skill);
  });

  it.each(ALL_SETUPS.map((setup) => [name(setup), setup] as const))('%s: repeatable, pure, and valid from the first turn to the last', (_, setup) => {
    const frozen = deepFreeze(startRun('9'));
    const opened = applyRunSetup(frozen, setup);
    expect(applyRunSetup(startRun('9'), setup)).toEqual(opened);
    let state: GameState = opened;
    for (let i = 0; i < 1000 && state.status === 'playing'; i++) {
      expect(validateGameState(state)).toBeNull();
      state = applyAction(state, decide(state, 'looter'));
    }
    expect(state.status).not.toBe('playing');
    expect(validateGameState(state)).toBeNull();
  });
});

describe('the setup in the save envelope', () => {
  it.each(ALL_SETUPS.map((setup) => [name(setup), setup] as const))('%s comes back with the save and reaches the record', (_, setup) => {
    const saves = memory();
    const state = applyRunSetup(start, setup);
    const run = { id: 'run-a', setup };
    savesForRun(saves, run).save('auto', state);
    expect(saves.load('auto')).toStrictEqual({ kind: 'ok', state, savedAt: 7, migratedFrom: null, run });
    expect(runRecord({ ...state, status: 'won' }, 'run-a', 1, setup)).toMatchObject(setup);
  });

  it.each([null, 'hard', {}, { difficulty: 'hard' }, { difficulty: 'nightmare', perk: null }, { difficulty: 'hard', perk: 'flight' }])(
    'setup = %j: playable, but the run counts as unrecorded instead of standard',
    (setup) => {
      const loaded = memory(JSON.stringify({ version: 4, savedAt: 7, state: start, run: { id: 'run-a', setup } })).load('auto');
      expect(loaded).toStrictEqual({ kind: 'ok', state: start, savedAt: 7, migratedFrom: null });
    },
  );
});
