import { UNLOCK_IDS, UNLOCK_RULES, type UnlockId, type UnlockRule } from '../data/runSetup';
import type { RunRecord } from './ProgressSchema';

function isMet(rule: UnlockRule, runs: readonly RunRecord[]): boolean {
  switch (rule.kind) {
    case 'win':
      return runs.some((run) => run.result === 'won' && run.difficulty === rule.difficulty);
    case 'level':
      return runs.some((run) => run.level >= rule.level);
    case 'boss':
      return runs.some((run) => run.bossDefeated);
    case 'runs':
      return runs.length >= rule.count;
  }
}

/** What these runs unlock beyond `unlocked`. Only ever adds: nothing already unlocked is checked again. */
export function newUnlocks(runs: readonly RunRecord[], unlocked: readonly UnlockId[]): UnlockId[] {
  return UNLOCK_IDS.filter((id) => !unlocked.includes(id) && isMet(UNLOCK_RULES[id], runs));
}
