import type { LogEntry } from '../core/GameState';

export interface LogGroup {
  turn: number;
  message: string;
  /** How many identical entries in a row this line stands for. */
  count: number;
}

/**
 * Display-only: folds runs of identical log entries (same turn, same message)
 * into one line with a count, so a refused action pressed ten times reads as
 * "… ×10". The game state and save files keep the plain entries.
 */
export function groupLog(entries: readonly LogEntry[]): LogGroup[] {
  const groups: LogGroup[] = [];
  for (const entry of entries) {
    const last = groups[groups.length - 1];
    if (last && last.turn === entry.turn && last.message === entry.message) {
      last.count += 1;
    } else {
      groups.push({ turn: entry.turn, message: entry.message, count: 1 });
    }
  }
  return groups;
}
