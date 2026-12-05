import { describe, expect, it } from 'vitest';
import { groupLog } from '../src/components/logView';
import type { LogEntry } from '../src/core/GameState';

const entry = (turn: number, message: string): LogEntry => ({ turn, message });

describe('groupLog', () => {
  it('is empty for an empty log', () => {
    expect(groupLog([])).toEqual([]);
  });

  it('keeps distinct entries as they are, each with a count of 1', () => {
    expect(groupLog([entry(1, 'a'), entry(1, 'b'), entry(2, 'c')])).toEqual([
      { turn: 1, message: 'a', count: 1 },
      { turn: 1, message: 'b', count: 1 },
      { turn: 2, message: 'c', count: 1 },
    ]);
  });

  it('folds a run of identical entries in the same turn into one line with a count', () => {
    const log = Array.from({ length: 10 }, () => entry(3, '前方有敵人。'));
    expect(groupLog(log)).toEqual([{ turn: 3, message: '前方有敵人。', count: 10 }]);
  });

  it('does not fold the same message across turns', () => {
    expect(groupLog([entry(1, '前方有敵人。'), entry(2, '前方有敵人。')])).toHaveLength(2);
  });

  it('does not fold identical messages that are not next to each other', () => {
    expect(groupLog([entry(1, 'a'), entry(1, 'b'), entry(1, 'a')]).map((g) => g.count)).toEqual([1, 1, 1]);
  });

  it('counts each run separately', () => {
    const groups = groupLog([entry(1, 'a'), entry(1, 'a'), entry(1, 'b'), entry(1, 'a'), entry(1, 'a'), entry(1, 'a')]);
    expect(groups.map((g) => [g.message, g.count])).toEqual([
      ['a', 2],
      ['b', 1],
      ['a', 3],
    ]);
  });

  it('never changes the entries it is given', () => {
    const log = [entry(1, 'a'), entry(1, 'a')];
    const snapshot = structuredClone(log);
    groupLog(log);
    expect(log).toEqual(snapshot);
  });
});
