import type { GameState } from './GameState';

function deepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, i) => deepEqual(item, b[i]));
  }
  const objA = a as Record<string, unknown>;
  const objB = b as Record<string, unknown>;
  const keys = Object.keys(objA);
  return keys.length === Object.keys(objB).length && keys.every((key) => key in objB && deepEqual(objA[key], objB[key]));
}

/**
 * True when `next` differs from `prev` in anything except the message log.
 * A rejected action (bumping a wall, moving with no movement left) leaves the
 * game itself unchanged even if it adds a log line, so it does not count.
 */
export function hasGameplayChange(prev: GameState, next: GameState): boolean {
  if (prev === next) return false;
  return !deepEqual({ ...prev, log: null }, { ...next, log: null });
}
