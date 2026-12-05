import { describe, expect, it } from 'vitest';
import { keyToIntent, type KeyInfo } from '../src/components/input';

const press = (key: string, extra: Partial<KeyInfo> = {}): ReturnType<typeof keyToIntent> =>
  keyToIntent({ key, repeat: false, ctrlKey: false, metaKey: false, altKey: false, target: 'other', ...extra });

describe('keyToIntent: movement', () => {
  it.each([
    ['ArrowUp', 'up'],
    ['ArrowDown', 'down'],
    ['ArrowLeft', 'left'],
    ['ArrowRight', 'right'],
    ['w', 'up'],
    ['s', 'down'],
    ['a', 'left'],
    ['d', 'right'],
    ['W', 'up'],
    ['D', 'right'],
  ])('%s moves %s', (key, direction) => {
    expect(press(key)).toEqual({ type: 'move', direction });
  });

  it('may repeat: holding a movement key keeps walking', () => {
    expect(press('ArrowLeft', { repeat: true })).toEqual({ type: 'move', direction: 'left' });
    expect(press('d', { repeat: true })).toEqual({ type: 'move', direction: 'right' });
  });
});

describe('keyToIntent: ending the turn and attacking', () => {
  it('Space and Enter end the turn', () => {
    expect(press(' ')).toEqual({ type: 'endTurn' });
    expect(press('Enter')).toEqual({ type: 'endTurn' });
  });

  it('F (either case) attacks the nearest enemy', () => {
    expect(press('f')).toEqual({ type: 'attackNearest' });
    expect(press('F')).toEqual({ type: 'attackNearest' });
  });

  it('holding Space, Enter or F does nothing after the first press', () => {
    expect(press(' ', { repeat: true })).toBeNull();
    expect(press('Enter', { repeat: true })).toBeNull();
    expect(press('f', { repeat: true })).toBeNull();
  });
});

describe('keyToIntent: leaving things alone', () => {
  it('never touches browser shortcuts', () => {
    for (const key of ['s', 'd', 'a', 'w', 'f', ' ', 'Enter', 'ArrowUp']) {
      expect(press(key, { ctrlKey: true }), `ctrl+${key}`).toBeNull();
      expect(press(key, { metaKey: true }), `meta+${key}`).toBeNull();
      expect(press(key, { altKey: true }), `alt+${key}`).toBeNull();
    }
  });

  it('never touches typing in a text field', () => {
    for (const key of ['a', 'd', 'f', ' ', 'Enter', 'ArrowLeft']) {
      expect(press(key, { target: 'text' }), key).toBeNull();
    }
  });

  it('leaves Space and Enter to a focused button, so the click and the shortcut cannot both end the turn', () => {
    expect(press(' ', { target: 'button' })).toBeNull();
    expect(press('Enter', { target: 'button' })).toBeNull();
  });

  it('still handles movement and F while a button has focus', () => {
    expect(press('ArrowRight', { target: 'button' })).toEqual({ type: 'move', direction: 'right' });
    expect(press('f', { target: 'button' })).toEqual({ type: 'attackNearest' });
  });

  it('ignores every other key', () => {
    for (const key of ['x', 'Tab', 'Escape', 'Shift', '1', 'q']) {
      expect(press(key), key).toBeNull();
    }
  });
});
