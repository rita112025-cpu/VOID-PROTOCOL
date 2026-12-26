import { describe, expect, it } from 'vitest';
import { MAX_RUNS, parseProgress, validateRun, type RunRecord } from '../src/systems/ProgressSchema';

const won: RunRecord = {
  id: 'run-1',
  endedAt: 1_700_000_000_000,
  seed: 'T2722',
  difficulty: 'standard',
  perk: null,
  result: 'won',
  lostReason: null,
  turns: 32,
  level: 2,
  bossDefeated: true,
  weapon: 'energy-blade',
  armor: 'light-armor',
  chip: 'critical-chance',
  skills: [{ id: 'power-strike', level: 1 }],
};
const lost: RunRecord = { ...won, id: 'run-2', result: 'lost', lostReason: 'suffocation', bossDefeated: false, weapon: null, armor: null, chip: null, skills: [] };
const file = (patch: Record<string, unknown> = {}) => JSON.stringify({ version: 2, savedAt: 5, runs: [won, lost], unlocked: ['hard'], ...patch });

describe('validateRun', () => {
  it('accepts a full win, a bare loss and every lost reason', () => {
    expect(validateRun(won)).toBeNull();
    for (const lostReason of ['enemy', 'suffocation', 'event'] as const) expect(validateRun({ ...lost, lostReason })).toBeNull();
  });

  const BAD: ReadonlyArray<readonly [keyof RunRecord, unknown[]]> = [
    ['id', ['', 1, null]],
    ['endedAt', [-1, '1', null, NaN, Infinity]],
    ['seed', [1, null]],
    ['result', ['draw', null]],
    ['turns', [0, 1.5, '3', null]],
    ['level', [0, 100, 1.5, null]],
    ['bossDefeated', [1, 'true', null]],
    ['weapon', ['nope', 1, 'light-armor']],
    ['armor', ['nope', 1, 'railgun']],
    ['chip', ['nope', 1, 'railgun']],
    [
      'skills',
      [null, {}, [null], [{ id: 'nope', level: 1 }], [{ id: 'power-strike', level: 0 }], [{ id: 'power-strike', level: 99 }],
        [{ id: 'power-strike', level: 1 }, { id: 'power-strike', level: 2 }]],
    ],
  ];
  it.each(BAD.flatMap(([field, values]) => values.map((value) => [field, value] as const)))('rejects %s = %j', (field, value) => {
    expect(validateRun({ ...won, [field]: value })).toContain(field === 'result' ? 'run.result' : `run.${field}`);
  });

  it.each(Object.keys(won))('rejects a run without %s', (field) => {
    const copy: Record<string, unknown> = { ...won };
    delete copy[field];
    expect(validateRun(copy)).not.toBeNull();
  });

  it('the lost reason must match the result', () => {
    expect(validateRun({ ...won, lostReason: 'enemy' })).toBe('a won run has a lostReason');
    expect(validateRun({ ...lost, lostReason: null })).toBe('a lost run has no valid lostReason');
    expect(validateRun({ ...lost, lostReason: 'boredom' })).toBe('a lost run has no valid lostReason');
  });

  it.each([null, 1, 'x', []])('rejects %j as a run', (value) => {
    expect(validateRun(value)).toBe('run is not an object');
  });
});

describe('parseProgress', () => {
  it('reads a valid record unchanged, and an empty one', () => {
    expect(parseProgress(file())).toEqual({ kind: 'ok', runs: [won, lost], unlocked: ['hard'] });
    expect(parseProgress(file({ runs: [] }))).toEqual({ kind: 'ok', runs: [], unlocked: ['hard'] });
  });

  it.each([
    ['broken JSON', '{'],
    ['null', 'null'],
    ['a list', '[]'],
    ['no version', JSON.stringify({ savedAt: 1, runs: [] })],
    ['version 0', file({ version: 0 })],
    ['a fractional version', file({ version: 1.5 })],
    ['a text version', file({ version: '1' })],
    ['a bad savedAt', file({ savedAt: null })],
    ['runs not a list', file({ runs: {} })],
    ['one bad run among good ones', file({ runs: [won, { ...lost, turns: 0 }] })],
    ['a repeated id', file({ runs: [won, { ...lost, id: won.id }] })],
  ])('reports %s as corrupt', (_, raw) => {
    expect(parseProgress(raw).kind).toBe('corrupt');
  });

  it('accepts MAX_RUNS runs and rejects one more', () => {
    const runs = Array.from({ length: MAX_RUNS + 1 }, (_, i) => ({ ...lost, id: `r${i}` }));
    expect(parseProgress(file({ runs: runs.slice(1) })).kind).toBe('ok');
    expect(parseProgress(file({ runs }))).toEqual({ kind: 'corrupt', reason: 'runs has too many entries' });
  });

  it('a newer version is its own answer, whatever its contents', () => {
    expect(parseProgress(JSON.stringify({ version: 3, other: true }))).toEqual({ kind: 'too-new', version: 3 });
  });
});
