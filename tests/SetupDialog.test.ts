import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { SetupDialog } from '../src/components/SetupDialog';
import type { RunSetup, UnlockId } from '../src/data/runSetup';

const noop = (): void => {};
interface Options {
  unlocked?: UnlockId[];
  initial?: RunSetup;
  problem?: string;
  warning?: string;
  seed?: string;
}
const dialog = ({ unlocked = [], initial = { difficulty: 'standard', perk: null }, problem, warning, seed }: Options = {}) =>
  renderToStaticMarkup(
    createElement(SetupDialog, { seed: seed ?? null, initial, unlocked, problem: problem ?? null, warning: warning ?? null, onStart: noop, onCancel: noop }),
  );
/** Values of the radio buttons whose tag has this attribute. */
const radios = (html: string, attribute: string) =>
  [...html.matchAll(/<input[^>]*>/g)].filter(([tag]) => new RegExp(` ${attribute}=""`).test(tag)).map(([tag]) => /value="([^"]*)"/.exec(tag)![1]);

describe('SetupDialog', () => {
  it('disables what is locked and says how to unlock it', () => {
    const html = dialog({ unlocked: ['hard', 'pulse-training'] });
    expect(radios(html, 'disabled')).toEqual(['extreme', 'repair-training', 'strike-training']);
    for (const text of ['未解鎖：困難難度通關 1 次', '未解鎖：任一局達到 3 級', '未解鎖：擊敗 Boss 1 次']) expect(html).toContain(text);
    expect(html).not.toContain('完成 3 局');
  });

  it('starts from the setup it was given', () => {
    expect(radios(dialog(), 'checked')).toEqual(['standard', 'none']);
    expect(radios(dialog({ unlocked: ['hard', 'pulse-training'], initial: { difficulty: 'hard', perk: 'pulse-training' } }), 'checked')).toEqual(['hard', 'pulse-training']);
  });

  it('shows the warning and the problem only when there is one', () => {
    const html = dialog({ warning: 'replaces-save', problem: 'unreadable', seed: 'ALPHA' });
    for (const text of ['replaces-save', 'unreadable', 'Seed：ALPHA']) expect(html).toContain(text);
    expect(dialog()).not.toMatch(/setup-warning|setup-problem/);
    expect(dialog()).toContain('Seed：隨機');
  });
});
