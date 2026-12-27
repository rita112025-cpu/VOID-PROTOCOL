import { describe, expect, it } from 'vitest';
import { clearPrompt, describeClear, formatEndedAt, historyRows, progressProblem, progressStats, statRows } from '../src/components/progressView';
import type { LostReason } from '../src/core/GameState';
import { mergeRun } from '../src/systems/progressRuns';
import { MAX_RUNS, type RunRecord } from '../src/systems/ProgressSchema';

const run = (id: string, patch: Partial<RunRecord> = {}): RunRecord => ({
  id,
  endedAt: 1,
  seed: `seed-${id}`,
  difficulty: 'standard',
  perk: null,
  result: 'won',
  lostReason: null,
  turns: 30,
  level: 2,
  bossDefeated: true,
  weapon: null,
  armor: null,
  chip: null,
  skills: [],
  ...patch,
});
const loss = (id: string, lostReason: LostReason, patch: Partial<RunRecord> = {}) => run(id, { result: 'lost', lostReason, bossDefeated: false, ...patch });

describe('progressStats', () => {
  it('has nothing to say about no runs', () => {
    expect(progressStats([])).toBeNull();
  });

  it('one win', () => {
    expect(progressStats([run('a')])).toEqual({
      total: 1,
      wins: 1,
      winRate: 100,
      lostBy: { enemy: 0, suffocation: 0, event: 0 },
      fewestTurns: { standard: 30 },
      highestLevel: 2,
      bossDefeated: 1,
    });
  });

  it('only losses: no fewest-turn win, even though a loss was short', () => {
    const stats = progressStats([loss('a', 'enemy', { turns: 3 }), loss('b', 'event')])!;
    expect(stats).toMatchObject({ total: 2, wins: 0, winRate: 0, fewestTurns: {}, bossDefeated: 0 });
    expect(statRows(stats)).toContainEqual(['最少回合通關', '尚未通關']);
  });

  it('a mix, checked by hand', () => {
    const stats = progressStats([
      run('a', { turns: 41 }),
      loss('b', 'enemy', { turns: 5, level: 6 }),
      loss('c', 'enemy', { bossDefeated: true }),
      loss('d', 'suffocation'),
      loss('e', 'event'),
      run('f', { turns: 28 }),
    ])!;
    expect(statRows(stats)).toEqual([
      ['總局數', '6 局'],
      ['通關', '2 局（33.3%）'],
      ['最少回合通關', '標準 28 回合'],
      ['最高等級', 'Lv 6'],
      ['擊敗 Boss', '3 局'],
      ['落敗原因', '被擊倒 2・窒息 1・事件 1'],
    ]);
  });

  it('keeps one fewest-turn win per difficulty', () => {
    const stats = progressStats([
      run('a', { turns: 20 }),
      run('b', { turns: 45, difficulty: 'extreme' }),
      run('c', { turns: 50, difficulty: 'extreme' }),
      loss('d', 'enemy', { turns: 2, difficulty: 'hard' }),
    ])!;
    expect(stats.fewestTurns).toEqual({ standard: 20, extreme: 45 });
    expect(statRows(stats)).toContainEqual(['最少回合通關', '標準 20 回合・極限 45 回合']);
  });

  it('forgets the oldest run once the record is full', () => {
    const full = [run('best', { turns: 9 }), ...Array.from({ length: MAX_RUNS - 1 }, (_, i) => loss(`r${i}`, 'enemy'))];
    expect(progressStats(full)).toMatchObject({ total: MAX_RUNS, wins: 1, winRate: 0.2, fewestTurns: { standard: 9 } });
    expect(progressStats(mergeRun(full, loss('new', 'event')).runs)).toMatchObject({
      total: MAX_RUNS,
      wins: 0,
      fewestTurns: {},
      lostBy: { enemy: MAX_RUNS - 1, suffocation: 0, event: 1 },
    });
  });
});

describe('historyRows', () => {
  it('lists the newest first and does not reorder the runs it was given', () => {
    const runs = Object.freeze([loss('a', 'suffocation', { turns: 12, level: 1 }), run('b')]);
    expect(historyRows(runs)).toEqual([
      { id: 'b', time: formatEndedAt(1), won: true, result: '成功脫離太空站', turns: 30, level: 2, seed: 'seed-b', setup: { difficulty: 'standard', perk: null } },
      { id: 'a', time: formatEndedAt(1), won: false, result: '你窒息了', turns: 12, level: 1, seed: 'seed-a', setup: { difficulty: 'standard', perk: null } },
    ]);
  });

  it('carries the setup, so playing it again is the same run', () => {
    expect(historyRows([run('a', { difficulty: 'hard', perk: 'pulse-training' })])[0]!.setup).toEqual({ difficulty: 'hard', perk: 'pulse-training' });
  });

  it('a loss that later became a win moves to the top', () => {
    const { runs } = mergeRun([loss('a', 'enemy'), run('b')], run('a'));
    expect(historyRows(runs).map((row) => row.id)).toEqual(['a', 'b']);
  });

  it('shows local time, and survives an impossible one', () => {
    expect(formatEndedAt(new Date(2026, 0, 5, 9, 7).getTime())).toBe('2026/01/05 09:07');
    expect(formatEndedAt(1e300)).toBe('時間不明');
  });
});

describe('problems and clearing', () => {
  const ok = { kind: 'ok', runs: [run('a'), run('b')], unlocked: [] } as const;
  it('each unreadable state has its own explanation; readable ones have none', () => {
    const texts = [
      progressProblem({ kind: 'corrupt', reason: 'x' }),
      progressProblem({ kind: 'too-new', version: 2 }),
      progressProblem({ kind: 'unavailable', reason: 'Error: denied' }),
    ];
    expect(texts[0]).toContain('先備份');
    expect(texts[1]).toContain('請重新整理頁面');
    expect(texts[2]).toContain('denied');
    expect(progressProblem({ kind: 'empty' })).toBeNull();
    expect(progressProblem({ ...ok, runs: [], unlocked: [] })).toBeNull();
  });

  it('says what will be lost and what will not', () => {
    const prompt = clearPrompt({ ...ok, runs: [...ok.runs], unlocked: [] })!;
    for (const part of ['2 局', '無法復原', '手動存檔', '設定']) expect(prompt.message).toContain(part);
  });

  it('says that unlocks are kept, or lost with a corrupt record', () => {
    expect(clearPrompt({ ...ok, runs: [...ok.runs], unlocked: ['hard'] })!.message).toContain('已解鎖的難度和能力會保留');
    const { message } = clearPrompt({ kind: 'corrupt', reason: 'x' })!;
    expect(message).toContain('解鎖也會消失');
    expect(message).not.toContain('會保留');
  });

  it('for a corrupt record promises the backup instead of a deletion', () => {
    const { message } = clearPrompt({ kind: 'corrupt', reason: 'x' })!;
    expect(message).toContain('備份');
    expect(message).not.toContain('無法復原');
  });

  it('offers no clearing when there is nothing to clear or it may not be touched', () => {
    expect(clearPrompt({ kind: 'empty' })).toBeNull();
    expect(clearPrompt({ kind: 'ok', runs: [], unlocked: [] })).toBeNull();
    expect(clearPrompt({ kind: 'too-new', version: 2 })).toBeNull();
    expect(clearPrompt({ kind: 'unavailable', reason: 'x' })).toBeNull();
  });

  it('reports how clearing went', () => {
    expect(describeClear({ ok: true, backupKey: null })).toBe('紀錄已清除。');
    expect(describeClear({ ok: true, backupKey: 'key-1' })).toContain('key-1');
    expect(describeClear({ ok: false, error: 'write-failed', detail: 'full' })).toBe('沒有清除成功，原本的紀錄沒有更動（full）。');
    expect(describeClear({ ok: false, error: 'too-new', detail: 'x' })).toContain('請重新整理頁面');
  });
});
