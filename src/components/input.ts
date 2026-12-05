import type { Direction } from '../core/geometry';

export type Intent =
  | { type: 'move'; direction: Direction }
  | { type: 'endTurn' }
  | { type: 'attackNearest' };

/** Where the key press happened: typing in a field, on a focused button, or anywhere else. */
export type KeyTarget = 'text' | 'button' | 'other';

export interface KeyInfo {
  key: string;
  repeat: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  target: KeyTarget;
}

const KEY_TO_DIRECTION: Readonly<Record<string, Direction>> = {
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right',
  w: 'up',
  s: 'down',
  a: 'left',
  d: 'right',
};

/**
 * What a key press means in the game, or null to leave it alone.
 * - Browser shortcuts (Ctrl / Meta / Alt) and typing in a field are never touched.
 * - Movement may repeat (holding a key keeps walking); ending the turn and attacking
 *   may not, so holding Space or F cannot skip turns or spam attacks.
 * - Space and Enter on a focused button are left to the button itself, otherwise the
 *   button click and the shortcut would both fire and end the turn twice.
 */
export function keyToIntent(info: KeyInfo): Intent | null {
  if (info.ctrlKey || info.metaKey || info.altKey || info.target === 'text') return null;
  const key = info.key.length === 1 ? info.key.toLowerCase() : info.key;

  const direction = KEY_TO_DIRECTION[key];
  if (direction) return { type: 'move', direction };

  if (key === ' ' || key === 'Enter') {
    if (info.repeat || info.target === 'button') return null;
    return { type: 'endTurn' };
  }
  if (key === 'f') {
    return info.repeat ? null : { type: 'attackNearest' };
  }
  return null;
}
