import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { CombatPanel } from '../src/components/CombatPanel';
import { enemyStateView } from '../src/components/enemyView';
import { GameScreen } from '../src/components/GameScreen';
import { canSaveManually, saveManually } from '../src/components/manualSave';
import { newGamePrompt } from '../src/components/saveMessages';
import { startRun } from '../src/core/GameEngine';
import type { GameState, GameStatus } from '../src/core/GameState';
import { createEnemy, type EnemyAiState } from '../src/entities/Enemy';
import { drawGame, TILE_SIZE } from '../src/rendering/MapRenderer';
import { phaseLabelSide } from '../src/rendering/phaseLabel';
import { createSaveSystem, slotKey, type LoadResult } from '../src/systems/SaveSystem';

/** Phase 5 step 0b: the screen problems found in the 1366x768 play test (docs/PHASE5_PLAN.md section 9). */
const run = startRun('T2722');
const ended = (status: GameStatus): GameState => ({ ...run, status, lostReason: status === 'lost' ? 'enemy' : null });

function memorySaves() {
  const store = new Map<string, string>();
  const saves = createSaveSystem({
    storage: { getItem: (key) => store.get(key) ?? null, setItem: (key, value) => void store.set(key, value) },
    now: () => 1,
  });
  return { store, saves };
}

describe('0b-1: a finished run cannot replace the manual save', () => {
  it('is allowed while playing, refused once won or lost', () => {
    expect(canSaveManually(run)).toBe(true);
    expect(canSaveManually(ended('lost'))).toBe(false);
    expect(canSaveManually(ended('won'))).toBe(false);
  });

  it.each(['lost', 'won'] as const)('keeps the earlier manual save byte for byte after the run is %s', (status) => {
    const { store, saves } = memorySaves();
    expect(saveManually(saves, run)).toEqual({ ok: true, backupKey: null });
    const before = store.get(slotKey('manual'));
    expect(saveManually(saves, ended(status))).toBeNull();
    expect(store.get(slotKey('manual'))).toBe(before);
    expect(store.size).toBe(1);
  });

  it.each([
    ['playing', false],
    ['lost', true],
    ['won', true],
  ] as const)('the button on a %s run: disabled = %s', (status, disabled) => {
    const html = renderToStaticMarkup(
      createElement(GameScreen, { initialState: ended(status), saveSystem: memorySaves().saves, onExit: () => {}, onRestart: () => {} }),
    );
    const button = /<button[^>]*>手動存檔<\/button>/.exec(html)?.[0];
    expect(button).toBeDefined();
    expect(/\sdisabled=""/.test(button!)).toBe(disabled);
  });
});

describe('0b-3: a new game asks first when an auto save could be continued', () => {
  const ok = (state: GameState): LoadResult => ({ kind: 'ok', state, savedAt: 1, migratedFrom: null });

  it('names the seed and turn that would be lost', () => {
    const prompt = newGamePrompt(ok({ ...run, turn: 7 }));
    expect(prompt?.title).toBe('開始新遊戲？');
    expect(prompt?.message).toContain('Seed T2722・第 7 回合');
    expect(prompt?.message).toContain('自動存檔');
  });

  it('does not ask when there is nothing to continue', () => {
    expect(newGamePrompt({ kind: 'empty' })).toBeNull();
    expect(newGamePrompt(ok(ended('lost')))).toBeNull();
    expect(newGamePrompt(ok(ended('won')))).toBeNull();
    expect(newGamePrompt({ kind: 'corrupt', code: 'invalid-json', reason: 'x' })).toBeNull();
    expect(newGamePrompt({ kind: 'unavailable', reason: 'x' })).toBeNull();
  });
});

describe('0b-6: an awake boss is not shown as waiting', () => {
  const boss = run.enemies.find((enemy) => enemy.kind === 'overseer')!;
  const other = run.enemies.find((enemy) => enemy.kind !== 'overseer')!;
  const awake: GameState = { ...run, boss: { ...run.boss!, dormant: false } };
  const label = (state: GameState, enemy: typeof boss, aiState: EnemyAiState) => enemyStateView(state, { ...enemy, aiState }).label;

  it('awake and idle reads 已啟動; asleep stays 待命; chase and search are unchanged', () => {
    expect(label(awake, boss, 'idle')).toBe('已啟動');
    expect(label(run, boss, 'idle')).toBe('待命');
    expect(label(awake, boss, 'chase')).toBe('追擊');
    expect(label(awake, boss, 'search')).toBe('搜尋');
  });

  it('other enemies are unchanged while the boss is awake', () => {
    expect(label(awake, other, 'idle')).toBe('待命');
    expect(label(awake, other, 'chase')).toBe('追擊');
  });

  it('the enemy list shows it', () => {
    const render = (state: GameState) =>
      renderToStaticMarkup(createElement(CombatPanel, { state: { ...state, enemies: [boss] }, onAttack: () => {} }));
    expect(render(awake)).toContain('已啟動');
    expect(render(awake)).not.toContain('待命');
    expect(render(run)).toContain('待命');
    expect(render(run)).toContain('休眠');
  });
});

describe('0b-4 and 0b-5: map labels are drawn last and clear of the letters', () => {
  const boss = run.enemies.find((enemy) => enemy.kind === 'overseer')!;
  const guardian = run.enemies.find((enemy) => enemy.kind === 'guardian')!;
  const at = (dx: number, dy: number) => ({ x: boss.position.x + dx, y: boss.position.y + dy });
  const drone = (id: number, dx: number, dy: number) => ({ ...createEnemy('drone', id, at(dx, dy)), summoned: true });
  const fight = (summons: ReturnType<typeof drone>[]): GameState => ({
    ...run,
    enemies: [boss, ...summons],
    boss: { ...run.boss!, dormant: false, phase: 3, overloadTimer: 2 },
  });

  interface TextCall { text: string; x: number; y: number; fill: string }
  /** Every text the renderer writes, in order (a canvas stand-in that ignores all other drawing). */
  function textsOf(state: GameState): TextCall[] {
    const calls: TextCall[] = [];
    const target: Record<string, unknown> = {
      fillText: (text: string, x: number, y: number) => calls.push({ text, x, y, fill: String(target.fillStyle) }),
    };
    const ctx = new Proxy(target, { get: (t, key) => t[key as string] ?? (() => {}) });
    drawGame(ctx as unknown as CanvasRenderingContext2D, state);
    return calls;
  }

  it('phase and countdown come after every enemy letter, even for summons later in the list', () => {
    const texts = textsOf(fight([drone(90, 0, -1), drone(91, 1, 0)])).map((call) => call.text);
    expect(texts).toEqual(['O', 'D', 'D', '第3階段', '2']);
  });

  it('the countdown is off the O, on the right edge of the boss tile', () => {
    const texts = textsOf(fight([]));
    const letter = texts.find((call) => call.text === 'O')!;
    const count = texts.find((call) => call.text === '2')!;
    // Badge radius 6, letter at most 4 px either side of its centre.
    expect(count.x - 6).toBeGreaterThan(letter.x + 4);
  });

  it('the phase label avoids a summon above the boss when the row below is free', () => {
    expect(phaseLabelSide(fight([]), boss.position)).toBe('above');
    expect(phaseLabelSide(fight([drone(90, 0, -1)]), boss.position)).toBe('below');
    expect(phaseLabelSide(fight([drone(90, 1, -1)]), boss.position)).toBe('below');
    expect(phaseLabelSide(fight([drone(90, 0, -1), drone(91, 0, 1)]), boss.position)).toBe('above');
  });

  it('the 防 badge is not the Guardian yellow, clears the G, and appears only in the stance', () => {
    const stance = (active: boolean): GameState => ({ ...run, enemies: [{ ...guardian, guard: { actions: 0, active } }] });
    const texts = textsOf(stance(true));
    const letter = texts.find((call) => call.text === 'G')!;
    const badge = texts.find((call) => call.text === '防')!;
    expect(badge.fill).not.toBe('#facc15');
    expect(badge.x - 6).toBeGreaterThan(letter.x + 4);
    expect(badge.y - 6).toBeGreaterThan(guardian.position.y * TILE_SIZE + 4);
    expect(textsOf(stance(false)).some((call) => call.text === '防')).toBe(false);
  });
});
