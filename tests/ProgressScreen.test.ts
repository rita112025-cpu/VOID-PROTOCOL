import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { startRandomRun } from '../src/App';
import { MainMenu } from '../src/components/MainMenu';
import { ProgressScreen } from '../src/components/ProgressScreen';
import { ResultDialog } from '../src/components/ResultDialog';
import { recordBackupNotice } from '../src/components/resultView';
import { startRun } from '../src/core/GameEngine';
import type { RunRecord } from '../src/systems/ProgressSchema';
import type { ProgressLoad } from '../src/systems/ProgressStore';

const noop = (): void => {};
const won: RunRecord = {
  id: 'a',
  endedAt: 1,
  seed: 'OLD',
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
};
const lost: RunRecord = { ...won, id: 'b', seed: 'NEW', result: 'lost', lostReason: 'enemy' };
const page = (progress: ProgressLoad) =>
  renderToStaticMarkup(
    createElement(ProgressScreen, {
      progress,
      auto: { kind: 'empty' },
      startError: null,
      onReplay: noop,
      onClear: () => ({ ok: true as const, backupKey: null }),
      onBack: noop,
    }),
  );

describe('the records page', () => {
  it('shows the statistics and a replay button per run, newest first', () => {
    const html = page({ kind: 'ok', runs: [won, lost], unlocked: [] });
    expect(html).toContain('1 局（50%）');
    expect([...html.matchAll(/aria-label="以 Seed (\w+) 再玩"/g)].map((match) => match[1])).toEqual(['NEW', 'OLD']);
    expect(html).toContain('清除紀錄');
  });

  it.each([
    ['nothing stored', { kind: 'empty' }],
    ['a cleared record', { kind: 'ok', runs: [], unlocked: [] }],
  ] as const)('%s: says there are no records, without a 0%% or a clear button', (_, progress) => {
    const html = page(progress as ProgressLoad);
    expect(html).toContain('還沒有紀錄');
    expect(html).not.toMatch(/%）|清除紀錄|progress-history/);
  });

  it.each([
    ['corrupt', { kind: 'corrupt', reason: 'x' }, true],
    ['too new', { kind: 'too-new', version: 2 }, false],
    ['unavailable', { kind: 'unavailable', reason: 'x' }, false],
  ] as const)('%s: explains, never claims there are no records', (_, progress, canClear) => {
    const html = page(progress);
    expect(html).toContain('progress-problem');
    expect(html).not.toContain('還沒有紀錄');
    expect(html.includes('清除紀錄')).toBe(canClear);
  });
});

describe('ways into the records page', () => {
  const menu = (progress: ProgressLoad) =>
    renderToStaticMarkup(
      createElement(MainMenu, {
        saves: { auto: { kind: 'empty' }, manual: { kind: 'empty' } },
        progress,
        startError: null,
        onStart: noop,
        onContinue: noop,
        onOpenProgress: noop,
      }),
    );

  it('the menu always has the button, and warns only about a corrupt record', () => {
    for (const progress of [{ kind: 'empty' }, { kind: 'corrupt', reason: 'x' }] as const) expect(menu(progress)).toContain('>紀錄</button>');
    expect(menu({ kind: 'corrupt', reason: 'x' })).toContain('遊戲紀錄已損壞');
    expect(menu({ kind: 'empty' })).not.toContain('menu-progress-problem');
  });

  it('the result dialog has the history button only when it leads somewhere', () => {
    const dialog = (onHistory?: () => void) =>
      renderToStaticMarkup(
        createElement(ResultDialog, { view: { won: true, title: 't', rows: [] }, newBest: false, notice: null, onRestart: noop, onHistory, onClose: noop, onExit: noop }),
      );
    expect(dialog(noop)).toContain('看歷史');
    expect(dialog()).not.toContain('看歷史');
  });

  it('a run that replaced a corrupt record says where the old one went', () => {
    expect(recordBackupNotice({ ok: true, change: 'added', backupKey: 'key-1' })).toContain('key-1');
    expect(recordBackupNotice({ ok: true, change: 'added', backupKey: null })).toBeNull();
    expect(recordBackupNotice({ ok: false, error: 'write-failed', detail: 'x' })).toBeNull();
    expect(recordBackupNotice(null)).toBeNull();
  });
});

describe('startRandomRun', () => {
  const seeds = () => {
    let n = 0;
    return () => `S${++n}`;
  };

  it('starts a run with the seed it drew', () => {
    expect(startRandomRun(() => 'ALPHA')).toEqual(startRun('ALPHA'));
  });

  it('draws again when a seed has no map, and gives up after five', () => {
    const tried: string[] = [];
    const failUntil = (last: number) => (seed: string) => (tried.push(seed) < last ? null : startRun(seed));
    expect(startRandomRun(seeds(), failUntil(3))!.seed).toBe('S3');
    tried.length = 0;
    expect(startRandomRun(seeds(), failUntil(Infinity))).toBeNull();
    expect(tried).toEqual(['S1', 'S2', 'S3', 'S4', 'S5']);
  });
});
