import { describe, expect, it } from 'vitest';
import { createNewGame } from '../src/core/GameEngine';
import { backupNotice, describeLoadProblem, manualLoadPrompt, migrationNotice, redactPaths } from '../src/components/saveMessages';
import { parseSave, type LoadResult } from '../src/systems/SaveSystem';

function corruptFrom(raw: string): LoadResult {
  const parsed = parseSave(raw);
  if (parsed.kind !== 'corrupt') throw new Error('fixture should be corrupt');
  return parsed;
}

const okAuto: LoadResult = {
  kind: 'ok',
  state: { ...createNewGame('auto'), turn: 2 },
  savedAt: 1,
  migratedFrom: null,
};

describe('manualLoadPrompt (defect A confirmation)', () => {
  it('asks for confirmation and names the auto save turn when an auto save exists', () => {
    const prompt = manualLoadPrompt(okAuto);
    expect(prompt?.title).toBe('讀取手動存檔？');
    expect(prompt?.message).toContain('Seed auto・第 2 回合');
    expect(prompt?.message).toContain('當你開始新的遊戲操作時');
  });

  it('also confirms when the auto slot exists but cannot be read', () => {
    expect(manualLoadPrompt(corruptFrom('{broken'))).not.toBeNull();
  });

  // User rule (2026-11-20): confirm whenever an auto save exists. These two pin
  // that decision for the edge cases the reviewer raised; changing them needs the user's call.
  it('still confirms when the auto save is a finished run', () => {
    expect(manualLoadPrompt({ ...okAuto, state: { ...okAuto.state, status: 'won' } })).not.toBeNull();
  });

  it('still confirms when the auto save is identical to the manual save', () => {
    const same = createNewGame('same');
    expect(manualLoadPrompt({ kind: 'ok', state: same, savedAt: 1, migratedFrom: null })).not.toBeNull();
  });

  it('does not ask when there is no auto save', () => {
    expect(manualLoadPrompt({ kind: 'empty' })).toBeNull();
    expect(manualLoadPrompt({ kind: 'unavailable', reason: 'SecurityError: denied' })).toBeNull();
  });
});

describe('describeLoadProblem (defect B wording)', () => {
  it('shows plain wording and keeps the raw error only in the details', () => {
    const problem = describeLoadProblem('自動存檔', corruptFrom('{broken'))!;
    expect(problem.title).toBe('自動存檔無法讀取');
    expect(problem.body).toContain('存檔資料可能已損壞，或與目前遊戲版本不相容');
    expect(`${problem.title}${problem.body}`).not.toMatch(/SyntaxError|JSON/);
    expect(problem.details.code).toBe('invalid-json');
    expect(problem.details.detail).toMatch(/SyntaxError/);
  });

  it('explains a too-new save separately and keeps its code', () => {
    const problem = describeLoadProblem('手動存檔', corruptFrom(JSON.stringify({ version: 99, state: {} })))!;
    expect(problem.body).toContain('較新的遊戲版本');
    expect(problem.details.code).toBe('version-too-new');
  });

  it('describes unavailable storage without the raw exception in the main text', () => {
    const problem = describeLoadProblem('自動存檔', { kind: 'unavailable', reason: 'SecurityError: access denied' })!;
    expect(`${problem.title}${problem.body}`).not.toContain('SecurityError');
    expect(problem.details).toEqual({ code: 'storage-unavailable', detail: 'SecurityError: access denied' });
  });

  it('returns null when there is nothing to report', () => {
    expect(describeLoadProblem('自動存檔', { kind: 'empty' })).toBeNull();
    expect(describeLoadProblem('自動存檔', okAuto)).toBeNull();
  });

  it('never shows absolute local paths in the details', () => {
    const problem = describeLoadProblem('自動存檔', {
      kind: 'unavailable',
      reason: 'Error: cannot open C:\\Users\\someone\\AppData\\Local\\store.db and /home/someone/.config/app/store',
    })!;
    expect(problem.details.detail).not.toMatch(/Users|someone|home/);
    expect(problem.details.detail).toBe('Error: cannot open <path> and <path>');
  });
});

describe('migrationNotice', () => {
  it('tells the player an upgraded save will be backed up before it is overwritten', () => {
    const notice = migrationNotice({ ...okAuto, migratedFrom: 1 });
    expect(notice).toBe('此存檔由舊版（v1）升級，第一次存檔前會先備份原始資料。');
  });

  it('says nothing for a current save, an empty slot, or one that cannot be read', () => {
    expect(migrationNotice(okAuto)).toBeNull();
    expect(migrationNotice({ kind: 'empty' })).toBeNull();
    expect(migrationNotice(corruptFrom('{broken'))).toBeNull();
    expect(migrationNotice({ kind: 'unavailable', reason: 'denied' })).toBeNull();
  });
});

describe('backupNotice', () => {
  it('says a corrupt save was backed up', () => {
    expect(backupNotice('自動存檔', 'k:backup:1', 'corrupt')).toBe('舊的自動存檔已損壞，已備份至 k:backup:1。');
  });

  it('says an upgraded save was backed up, without calling it corrupt', () => {
    const text = backupNotice('手動存檔', 'k:backup:2', 'migrated');
    expect(text).toBe('舊版手動存檔已升級，原始資料已備份至 k:backup:2。');
    expect(text).not.toContain('損壞');
  });
});

describe('redactPaths', () => {
  it.each([
    ['C:\\Users\\x\\a.json', '<path>'],
    ['file:///C:/x/save.json', '<path>'],
    ['D:/games/void/save.json', '<path>'],
    ['/home/x/a', '<path>'],
    ['/Users/x/Library/a', '<path>'],
    ['/root/.cache/a', '<path>'],
    ['failed at C:\\tmp\\a.json (read)', 'failed at <path> (read)'],
    ['\\\\server\\share\\a.json', '<path>'],
  ])('redacts %s', (input, expected) => {
    expect(redactPaths(input)).toBe(expected);
  });

  it('leaves slashes in ordinary text alone', () => {
    expect(redactPaths('and/or 1/2')).toBe('and/or 1/2');
    expect(redactPaths('version 2/3 of the save, see /docs/help')).toBe('version 2/3 of the save, see /docs/help');
  });

  it('leaves web URLs and relative home paths readable', () => {
    expect(redactPaths('see https://example.com/a/b')).toBe('see https://example.com/a/b');
    expect(redactPaths('see https://example.com/home/a')).toBe('see https://example.com/home/a');
    expect(redactPaths('~/x/a.json')).toBe('~/x/a.json');
  });

  it('keeps ordinary messages unchanged', () => {
    const message = "SyntaxError: Expected property name or '}' in JSON at position 1 (line 1 column 2)";
    expect(redactPaths(message)).toBe(message);
    expect(redactPaths('save version 2 is newer than supported 1')).toBe('save version 2 is newer than supported 1');
  });
});
