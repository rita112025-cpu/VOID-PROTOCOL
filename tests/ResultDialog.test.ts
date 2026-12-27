import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { GameScreen } from '../src/components/GameScreen';
import { ResultDialog } from '../src/components/ResultDialog';
import { isFewestTurnsWin, missingRecordNotice, resultView } from '../src/components/resultView';
import { startRun } from '../src/core/GameEngine';
import type { GameState } from '../src/core/GameState';
import type { UnlockId } from '../src/data/runSetup';
import type { RunRecord } from '../src/systems/ProgressSchema';
import { createSaveSystem } from '../src/systems/SaveSystem';
import { withPlayer } from './helpers/loadout';

const playing = startRun('result-dialog');
const won: GameState = { ...playing, status: 'won', turn: 30 };
const lost: GameState = { ...playing, status: 'lost', lostReason: 'enemy', turn: 12 };
const record = (id: string, turns: number, result: 'won' | 'lost' = 'won'): RunRecord => ({
  id,
  endedAt: 1,
  seed: 's',
  difficulty: 'standard',
  perk: null,
  result,
  lostReason: result === 'lost' ? 'enemy' : null,
  turns,
  level: 1,
  bossDefeated: result === 'won',
  weapon: null,
  armor: null,
  chip: null,
  skills: [],
});

describe('resultView', () => {
  it('is null while the run is being played', () => {
    expect(resultView(playing)).toBeNull();
  });

  it('a win with gear and skills', () => {
    const state = withPlayer(won, {
      stats: { level: 3 },
      equipment: { weapon: 'energy-blade', armor: 'light-armor', chip: 'damage-boost' },
      skills: [{ id: 'power-strike', level: 2 }, { id: 'tough-hide', level: 1 }],
    });
    expect(resultView(state)).toEqual({
      won: true,
      title: '成功脫離太空站',
      rows: [
        ['回合', '30'],
        ['等級', 'Lv 3'],
        ['武器', 'Energy Blade'],
        ['防具', 'Light Armor'],
        ['晶片', 'Damage Boost'],
        ['技能', 'Power Strike Lv 2、Tough Hide Lv 1'],
        ['Seed', 'result-dialog'],
      ],
    });
  });

  it.each([
    ['enemy', '你被擊倒了'],
    ['suffocation', '你窒息了'],
    ['event', '你在事件中喪命了'],
  ] as const)('a loss by %s, with nothing equipped or learned', (lostReason, title) => {
    const view = resultView({ ...lost, lostReason })!;
    expect(view).toMatchObject({ won: false, title });
    for (const label of ['武器', '防具', '晶片', '技能']) expect(view.rows.find(([name]) => name === label)![1], label).toBe('無');
  });
});

describe('the setup in the result', () => {
  it('is the first row when it is known', () => {
    expect(resultView(won, { difficulty: 'hard', perk: 'repair-training' })!.rows[0]).toEqual(['難度', '困難・維修專長']);
    expect(resultView(won, { difficulty: 'standard', perk: null })!.rows[0]).toEqual(['難度', '標準']);
  });
});

describe('isFewestTurnsWin', () => {
  it('compares only with wins on the same difficulty', () => {
    const hard = (id: string, turns: number): RunRecord => ({ ...record(id, turns), difficulty: 'hard' });
    expect(isFewestTurnsWin([record('old', 5), hard('me', 30)], 'me', won)).toBe(true);
    expect(isFewestTurnsWin([hard('old', 5), hard('me', 30)], 'me', won)).toBe(false);
  });

  it('a first win counts, whatever was lost before', () => {
    expect(isFewestTurnsWin([record('old', 3, 'lost'), record('me', 30)], 'me', won)).toBe(true);
  });

  it('must beat every other win; a tie does not count', () => {
    const against = (turns: number) => isFewestTurnsWin([record('x', 99), record('old', turns), record('me', 30)], 'me', won);
    expect([against(31), against(30), against(29)]).toEqual([true, false, false]);
  });

  it('never for a loss or a run that is not on record', () => {
    expect(isFewestTurnsWin([record('me', 12, 'lost')], 'me', lost)).toBe(false);
    expect(isFewestTurnsWin([record('me', 12)], 'me', lost)).toBe(false);
    expect(isFewestTurnsWin([], 'me', won)).toBe(false);
  });

  it('not for winning the same run again when the record kept the first win', () => {
    expect(isFewestTurnsWin([record('me', 40)], 'me', won)).toBe(false);
  });
});

describe('missingRecordNotice', () => {
  const run = { id: 'me' };
  it('explains old runs and failures, and is silent when the run was recorded', () => {
    expect(missingRecordNotice(undefined, null)).toBe('這一局的開局資料和目前版本不同，不列入紀錄。');
    expect(missingRecordNotice(run, { ok: false, error: 'write-failed', detail: 'full' })).toBe('這一局沒有記錄成功（full）。');
    expect(missingRecordNotice(run, { ok: false, error: 'too-new', detail: 'x' })).toContain('請重新整理頁面');
    expect(missingRecordNotice(run, { ok: true, change: 'added', backupKey: null })).toBeNull();
    expect(missingRecordNotice(run, null)).toBeNull();
  });
});

describe('the dialog on screen', () => {
  const noop = (): void => {};
  const screen = (state: GameState) =>
    renderToStaticMarkup(
      createElement(GameScreen, {
        initialState: state,
        run: { id: 'me' },
        saveSystem: createSaveSystem({ storage: { getItem: () => null, setItem: noop }, now: () => 1 }),
        onExit: noop,
        onRestart: noop,
        onNewGame: noop,
      }),
    );

  it('is not there while playing', () => {
    expect(screen(playing)).not.toContain('result-dialog"');
    expect(screen(playing)).not.toContain('看結算');
  });

  it.each([
    ['won', won, '成功脫離太空站'],
    ['lost', lost, '你被擊倒了'],
  ])('opens on a %s run with its buttons, over an inert game, without the old cards', (_, state, title) => {
    const html = screen(state);
    const dialog = html.slice(0, html.indexOf('inert'));
    expect(dialog).toContain('role="dialog"');
    expect(dialog).toContain(title);
    expect([...dialog.matchAll(/<button[^>]*>([^<]*)</g)].map((match) => match[1])).toEqual(['以相同 Seed 再玩', '開新局（隨機 Seed）', '看地圖', '回主選單']);
    expect(html).toContain('看結算');
    expect(html).not.toMatch(/win-card|game-over|重新開始/);
  });

  it('shows the setup of the run, and none for a run that cannot be recorded', () => {
    const header = (run: Parameters<typeof GameScreen>[0]['run']) =>
      /data-testid="setup">([^<]*)/.exec(
        renderToStaticMarkup(
          createElement(GameScreen, {
            initialState: playing,
            run,
            saveSystem: createSaveSystem({ storage: { getItem: () => null, setItem: noop }, now: () => 1 }),
            onExit: noop,
            onRestart: noop,
          }),
        ),
      )?.[1];
    expect(header({ id: 'me', setup: { difficulty: 'extreme', perk: 'strike-training' } })).toBe('極限・強襲專長');
    expect(header({ id: 'me' })).toBe('標準');
    expect(header(undefined)).toBeUndefined();
  });

  it('names what the run unlocked, only when there is something', () => {
    const render = (unlocked: UnlockId[]) =>
      renderToStaticMarkup(createElement(ResultDialog, { view: resultView(won)!, newBest: false, unlocked, notice: null, onRestart: noop, onClose: noop, onExit: noop }));
    expect(render(['hard', 'strike-training'])).toContain('新解鎖：困難難度、強襲專長');
    expect(render([])).not.toContain('new-unlocks');
  });

  it('shows the new-best mark and the notice only when asked to', () => {
    const render = (newBest: boolean, notice: string | null) =>
      renderToStaticMarkup(createElement(ResultDialog, { view: resultView(won)!, newBest, notice, onRestart: noop, onClose: noop, onExit: noop }));
    expect(render(true, 'why')).toMatch(/新紀錄[\s\S]*why/);
    expect(render(false, null)).not.toMatch(/新紀錄|record-notice/);
  });
});
