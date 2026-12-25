import { MAX_RUNS, type RunRecord } from './ProgressSchema';

export interface MergeResult {
  runs: RunRecord[];
  /** 'upgraded': a run recorded as lost was reloaded and won. */
  change: 'added' | 'upgraded' | 'unchanged';
}

/**
 * Adds a finished run, one record per id: a loss turns into a win when the same
 * run is reloaded and won; anything else keeps the first result. A new or
 * upgraded run goes last (it ended last), and beyond MAX_RUNS the oldest are
 * dropped. Never mutates `runs`.
 */
export function mergeRun(runs: readonly RunRecord[], run: RunRecord): MergeResult {
  const known = runs.find((candidate) => candidate.id === run.id);
  if (known === undefined) return { runs: [...runs, run].slice(-MAX_RUNS), change: 'added' };
  if (known.result === 'lost' && run.result === 'won') {
    return { runs: [...runs.filter((candidate) => candidate.id !== run.id), run], change: 'upgraded' };
  }
  return { runs: [...runs], change: 'unchanged' };
}
