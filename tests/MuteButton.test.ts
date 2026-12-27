import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { GameScreen } from '../src/components/GameScreen';
import { MainMenu } from '../src/components/MainMenu';
import { MuteButton, type SoundSwitch } from '../src/components/MuteButton';
import { startRun } from '../src/core/GameEngine';
import { createSaveSystem } from '../src/systems/SaveSystem';

const sound = (muted: boolean): SoundSwitch => ({ muted, onToggle: () => {} });
const saveSystem = createSaveSystem({ storage: { getItem: () => null, setItem: () => {} }, now: () => 1 });
const ignore = (): void => {};

const menu = (props: { sound?: SoundSwitch }): string =>
  renderToStaticMarkup(
    createElement(MainMenu, {
      saves: { auto: { kind: 'empty' }, manual: { kind: 'empty' } },
      progress: { kind: 'empty' },
      startError: null,
      onStart: ignore,
      onContinue: ignore,
      onOpenProgress: ignore,
      ...props,
    }),
  );
const game = (props: { sound?: SoundSwitch }): string =>
  renderToStaticMarkup(createElement(GameScreen, { initialState: startRun('mute'), saveSystem, onExit: ignore, onRestart: ignore, ...props }));

describe('MuteButton', () => {
  it.each([
    ['menu', menu],
    ['game', game],
  ])('the %s shows whether sound is on', (_, render) => {
    expect(render({ sound: sound(false) })).toContain('音效：開');
    expect(render({ sound: sound(true) })).toContain('音效：關');
    expect(render({})).not.toContain('音效');
  });

  it('gives up the focus after a mouse click, so Space ends the turn again, but not after a key press', () => {
    const onToggle = vi.fn();
    const button = MuteButton({ muted: false, onToggle });
    const press = (detail: number) => {
      const blur = vi.fn();
      button.props.onClick({ detail, currentTarget: { blur } });
      return blur.mock.calls.length;
    };
    expect([press(1), press(0)]).toEqual([1, 0]);
    expect(onToggle).toHaveBeenCalledTimes(2);
  });
});
