import { describe, expect, it } from 'vitest';
import { mergeRun } from '../src/systems/progressRuns';
import { MAX_RUNS, type RunRecord } from '../src/systems/ProgressSchema';

const run = (id: string, result: 'won' | 'lost', endedAt = 1): RunRecord => ({
  id,
  endedAt,
  seed: 's',
  difficulty: 'standard',
  perk: null,
  result,
  lostReason: result === 'lost' ? 'enemy' : null,
  turns: 5,
  level: 1,
  bossDefeated: result === 'won',
  weapon: null,
  armor: null,
  chip: null,
  skills: [],
});
const many = (count: number, result: 'won' | 'lost' = 'lost') => Array.from({ length: count }, (_, i) => run(`r${i}`, result, i));

describe('mergeRun: one record per run', () => {
  it('adds runs in the order they end', () => {
    const first = mergeRun([], run('a', 'lost'));
    expect(first).toEqual({ runs: [run('a', 'lost')], change: 'added' });
    expect(mergeRun(first.runs, run('b', 'won')).runs.map((r) => r.id)).toEqual(['a', 'b']);
  });

  it('lost, then won: becomes the win, as the latest run, still one record', () => {
    const merged = mergeRun([run('a', 'lost', 1), run('b', 'lost', 2)], run('a', 'won', 3));
    expect(merged).toEqual({ runs: [run('b', 'lost', 2), run('a', 'won', 3)], change: 'upgraded' });
  });

  it('won, then lost: stays won', () => {
    expect(mergeRun([run('a', 'won', 1)], run('a', 'lost', 2))).toEqual({ runs: [run('a', 'won', 1)], change: 'unchanged' });
  });

  it.each(['won', 'lost'] as const)('%s twice: the first result stays', (result) => {
    expect(mergeRun([run('a', result, 1)], run('a', result, 2))).toEqual({ runs: [run('a', result, 1)], change: 'unchanged' });
  });

  it('keeps exactly MAX_RUNS; the next run pushes out only the oldest', () => {
    expect(MAX_RUNS).toBe(500);
    const full = mergeRun(many(MAX_RUNS - 1), run('last', 'won')).runs;
    expect(full).toHaveLength(MAX_RUNS);
    expect(full[0]!.id).toBe('r0');
    const over = mergeRun(full, run('new', 'won')).runs;
    expect(over).toHaveLength(MAX_RUNS);
    expect(over[0]!.id).toBe('r1');
    expect(over.at(-1)!.id).toBe('new');
  });

  it('upgrading or repeating a run in a full record drops nobody', () => {
    const full = many(MAX_RUNS);
    for (const next of [run('r0', 'won'), run('r0', 'lost')]) {
      const { runs } = mergeRun(full, next);
      expect(new Set(runs.map((r) => r.id))).toEqual(new Set(full.map((r) => r.id)));
    }
  });

  it('never mutates the list it is given', () => {
    const before = Object.freeze([Object.freeze(run('a', 'lost'))]) as readonly RunRecord[];
    mergeRun(before, run('a', 'won'));
    mergeRun(before, run('b', 'won'));
    expect(before).toEqual([run('a', 'lost')]);
  });
});
