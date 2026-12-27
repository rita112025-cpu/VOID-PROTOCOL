import { describe, expect, it } from 'vitest';
import { comparePaired, skillUsage, summarizeSetup, verdict, wilson, type SetupRun } from './sim/step7Stats';

const run = (seed: number, outcome: SetupRun['outcome'], patch: Partial<SetupRun> = {}): SetupRun => ({
  seed,
  outcome,
  suffocated: false,
  turns: 10,
  skillUses: {},
  ...patch,
});

describe('wilson', () => {
  it.each([
    // Published values of the 95% Wilson interval, and the Phase 5 step 0a measurement.
    [5, 10, 0.2366, 0.7634],
    [0, 10, 0, 0.2775],
    [10, 10, 0.7225, 1],
    [2186, 5000, 0.4235, 0.451],
  ])('%i of %i', (count, total, low, high) => {
    const interval = wilson(count, total);
    expect(interval.rate).toBeCloseTo(count / total, 10);
    expect(interval.low).toBeCloseTo(low, 4);
    expect(interval.high).toBeCloseTo(high, 4);
  });

  it('refuses an empty group', () => {
    expect(() => wilson(0, 0)).toThrow();
  });
});

describe('verdict against 35%..45%', () => {
  it.each([
    [0.36, 0.44, 'met'],
    [0.35, 0.45, 'met'],
    [0.4235, 0.451, 'undetermined'],
    [0.349, 0.4, 'undetermined'],
    [0.3, 0.5, 'undetermined'],
    [0.451, 0.48, 'missed'],
    [0.3, 0.349, 'missed'],
  ] as const)('%d to %d is %s', (low, high, expected) => {
    expect(verdict({ rate: (low + high) / 2, low, high }, 0.35, 0.45)).toBe(expected);
  });
});

describe('comparePaired', () => {
  // 100 seeds: 15 turn from lost to won, 5 from won to lost, 30 are won twice, 50 lost twice.
  const outcome = (won: boolean) => (won ? 'won' : 'lost');
  const seeds = Array.from({ length: 100 }, (_, i) => i + 1);
  const base = seeds.map((seed) => run(seed, outcome(seed > 15 && seed <= 50)));
  const other = seeds.map((seed) => run(seed, outcome(seed <= 45)));

  it('counts both directions and the difference, worked out by hand', () => {
    const result = comparePaired(base, other);
    expect([result.lostToWon, result.wonToLost]).toEqual([15, 5]);
    // 0.10 +- 1.96 * sqrt(20 - 10 * 10 / 100) / 100
    expect(result.difference.rate).toBeCloseTo(0.1, 10);
    expect(result.difference.low).toBeCloseTo(0.0146, 4);
    expect(result.difference.high).toBeCloseTo(0.1854, 4);
  });

  it('matches runs by seed, not by position', () => {
    expect(comparePaired(base, [...other].reverse())).toEqual(comparePaired(base, other));
  });

  it('refuses groups with different or repeated seeds', () => {
    expect(() => comparePaired(base, other.slice(1))).toThrow();
    expect(() => comparePaired([run(1, 'won'), run(2, 'won')], [run(1, 'won'), run(3, 'won')])).toThrow();
    expect(() => comparePaired([run(1, 'won'), run(2, 'won')], [run(1, 'won'), run(1, 'won')])).toThrow();
  });

  it('an unfinished run is not a win', () => {
    expect(comparePaired([run(1, 'stuck')], [run(1, 'won')])).toMatchObject({ lostToWon: 1, wonToLost: 0 });
  });
});

describe('group numbers', () => {
  const runs = [
    run(1, 'won', { turns: 20, skillUses: { 'pulse-wave': 3 } }),
    run(2, 'lost', { turns: 30, suffocated: true, skillUses: { 'power-strike': 2 } }),
    run(3, 'turn-limit', { turns: 400 }),
    run(4, 'stuck', { turns: 50, skillUses: { 'pulse-wave': 1 } }),
  ];

  it('summarises wins, suffocations, turns and unfinished runs', () => {
    expect(summarizeSetup(runs)).toMatchObject({ runs: 4, wins: 1, suffocations: 1, meanTurns: 125, unfinished: 2 });
    expect(summarizeSetup(runs).suffocationRate.rate).toBe(0.25);
  });

  it('skill use is per run, counting the runs that never used it', () => {
    expect(skillUsage(runs, 'pulse-wave')).toEqual({ meanUses: 1, unusedRate: 0.5 });
    expect(skillUsage(runs, 'emergency-repair')).toEqual({ meanUses: 0, unusedRate: 1 });
  });
});
