import type { KeyInfo } from './input';

/**
 * While a skill offer waits, keys 1..9 pick that option (only as many as are
 * offered). Kept apart from keyToIntent on purpose: outside an offer the number
 * keys do nothing at all. Returns the option index (0-based) or null.
 */
export function offerIndexForKey(info: KeyInfo, optionCount: number): number | null {
  if (info.ctrlKey || info.metaKey || info.altKey || info.repeat || info.target === 'text') return null;
  if (!/^[1-9]$/.test(info.key)) return null;
  const index = Number(info.key) - 1;
  return index < optionCount ? index : null;
}
