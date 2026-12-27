import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { gameIntent } from '../src/components/dialogKeys';
import { HELP_PAGES, LEGEND, ROOM_LEGEND } from '../src/components/helpContent';
import { HelpDialog } from '../src/components/HelpDialog';
import type { KeyInfo } from '../src/components/input';
import { startRun } from '../src/core/GameEngine';
import { OXYGEN_DRAIN_PER_TURN, SUFFOCATION_DAMAGE } from '../src/data/balance';
import { ENEMY_KINDS, enemyDef, SPECIAL_ENEMY_KINDS } from '../src/data/enemies';
import { BASE_PLAYER_STATS, ITEM_USES_PER_TURN } from '../src/entities/Player';
import { ENEMY_COLOR, ENEMY_LETTER } from '../src/rendering/MapRenderer';

const noop = (): void => {};
const page = (initialPage: number, hintsOn = true): string =>
  renderToStaticMarkup(createElement(HelpDialog, { initialPage, hintsOn, onHintsChange: noop, onClose: noop }));
const key = (k: string): KeyInfo => ({ key: k, repeat: false, ctrlKey: false, metaKey: false, altKey: false, target: 'other' });
const rgb = (hex: string): [number, number, number] => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];

describe('HelpDialog', () => {
  it('has three pages, each with its title and buttons', () => {
    expect(HELP_PAGES.map(({ title }) => title)).toEqual(['目標', '一回合怎麼走', '地圖圖例']);
    HELP_PAGES.forEach(({ title }, i) => {
      const html = page(i);
      expect(html).toContain(title);
      expect(html).toContain('上一頁');
      expect(html.includes('跳過')).toBe(i < 2);
      expect(html).toContain(i < 2 ? '下一頁' : '知道了');
    });
    expect(page(0)).toMatch(/disabled=""[^>]*>上一頁/);
    expect(page(1)).not.toContain('disabled=""');
  });

  it('says the numbers and names the game uses', () => {
    expect(page(0)).toContain(enemyDef('overseer').name);
    const turn = page(1);
    for (const text of [
      `基本 ${BASE_PLAYER_STATS.movement} 格`,
      `扣 ${OXYGEN_DRAIN_PER_TURN} 點氧氣`,
      `扣 ${SUFFOCATION_DAMAGE} 點血`,
      `共 ${ITEM_USES_PER_TURN} 次`,
    ]) {
      expect(turn).toContain(text);
    }
  });

  it('shows every enemy with its letter, colour and name, and every other mark with words', () => {
    const html = page(2);
    for (const kind of [...ENEMY_KINDS, ...SPECIAL_ENEMY_KINDS]) {
      expect(LEGEND).toContainEqual({ label: enemyDef(kind).name, colour: ENEMY_COLOR[kind], shape: 'letter', letter: ENEMY_LETTER[kind] });
      expect(html).toContain(enemyDef(kind).name);
    }
    for (const { label, colour } of LEGEND) {
      expect(html).toContain(label);
      expect(html).toContain(colour);
    }
    for (const { name } of Object.values(ROOM_LEGEND)) expect(html).toContain(name);
  });

  it('calls the room colours what they are', () => {
    const [sr, sg, sb] = rgb(ROOM_LEGEND.supply.colour);
    expect(sg).toBeGreaterThan(Math.max(sr, sb));
    const [br, bg, bb] = rgb(ROOM_LEGEND.boss.colour);
    expect(br).toBeGreaterThan(Math.max(bg, bb) * 2);
    const [er, eg, eb] = rgb(ROOM_LEGEND.event.colour);
    expect(eb).toBeGreaterThan(er);
    expect(er).toBeGreaterThan(eg);
    const [nr, ng, nb] = rgb(ROOM_LEGEND.enemy.colour);
    expect(nr).toBeGreaterThan(ng);
    expect(ng).toBeGreaterThan(nb);
  });

  it('has a switch for the hints', () => {
    expect(page(0, true)).toContain('checked=""');
    expect(page(0, false)).not.toContain('checked=""');
  });
});

describe('gameIntent: keys while something is in front of the game', () => {
  const state = startRun('help-keys');
  const KEYS = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'w', 'a', 's', 'd', ' ', 'Enter', 'f'];

  it.each(KEYS)('"%s" plays the game, but not behind the help', (k) => {
    expect(gameIntent(state, key(k), false)).not.toBeNull();
    expect(gameIntent(state, key(k), true)).toBeNull();
  });

  it('nothing reaches the game behind a dialog or after the end', () => {
    const offered = { ...state, player: { ...state.player, skillOffer: ['power-strike' as const] } };
    for (const blocked of [offered, { ...state, status: 'lost' as const }, { ...state, status: 'won' as const }]) {
      expect(gameIntent(blocked, key(' '), false)).toBeNull();
    }
  });
});
