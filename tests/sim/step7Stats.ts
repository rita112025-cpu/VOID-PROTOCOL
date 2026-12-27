/** Statistics for the Phase 5 step 7 balance measurement (docs/PHASE5_PLAN.md 7). Test tooling only. */
import type { SkillId } from '../../src/data/skills';

/** 97.5th percentile of the normal distribution, for two-sided 95% intervals. */
const Z = 1.959964;

export interface Interval {
  rate: number;
  low: number;
  high: number;
}

/** Wilson score interval (95%) for `count` successes in `total` runs. */
export function wilson(count: number, total: number): Interval {
  if (total <= 0) throw new Error('an interval needs at least one run');
  const rate = count / total;
  const z2 = Z * Z;
  const centre = (rate + z2 / (2 * total)) / (1 + z2 / total);
  const half = (Z * Math.sqrt((rate * (1 - rate)) / total + z2 / (4 * total * total))) / (1 + z2 / total);
  return { rate, low: centre - half, high: centre + half };
}

export type Verdict = 'met' | 'missed' | 'undetermined';

/** Whether a rate lies in the target range: undetermined as soon as the interval crosses either limit. */
export function verdict(interval: Interval, min: number, max: number): Verdict {
  if (interval.low >= min && interval.high <= max) return 'met';
  if (interval.high < min || interval.low > max) return 'missed';
  return 'undetermined';
}

export interface PairedComparison {
  lostToWon: number;
  wonToLost: number;
  /** Change in win rate, with its 95% interval for paired runs. */
  difference: Interval;
}

/** What one measured run contributes; kept small because every run is printed. */
export interface SetupRun {
  seed: number;
  outcome: 'won' | 'lost' | 'stuck' | 'turn-limit';
  suffocated: boolean;
  turns: number;
  skillUses: Partial<Record<SkillId, number>>;
}

/** Compares the same seeds played with two setups. */
export function comparePaired(base: readonly SetupRun[], other: readonly SetupRun[]): PairedComparison {
  const bySeed = new Map(base.map((run) => [run.seed, run]));
  if (bySeed.size !== base.length || other.length !== base.length || base.length === 0) throw new Error('the two groups must hold the same seeds once each');
  let lostToWon = 0;
  let wonToLost = 0;
  for (const run of other) {
    const before = bySeed.get(run.seed);
    if (before === undefined) throw new Error(`seed ${run.seed} is missing from the base group`);
    bySeed.delete(run.seed);
    if (before.outcome !== 'won' && run.outcome === 'won') lostToWon++;
    if (before.outcome === 'won' && run.outcome !== 'won') wonToLost++;
  }
  const n = base.length;
  const change = lostToWon - wonToLost;
  const rate = change / n;
  const half = (Z * Math.sqrt(lostToWon + wonToLost - (change * change) / n)) / n;
  return { lostToWon, wonToLost, difference: { rate, low: rate - half, high: rate + half } };
}

export interface SkillUsage {
  meanUses: number;
  /** Share of runs that never used the skill. */
  unusedRate: number;
}

export function skillUsage(runs: readonly SetupRun[], skill: SkillId): SkillUsage {
  const uses = runs.map((run) => run.skillUses[skill] ?? 0);
  return {
    meanUses: uses.reduce((sum, count) => sum + count, 0) / runs.length,
    unusedRate: uses.filter((count) => count === 0).length / runs.length,
  };
}

export interface GroupSummary {
  runs: number;
  wins: number;
  winRate: Interval;
  suffocations: number;
  suffocationRate: Interval;
  meanTurns: number;
  /** Runs the bot could not finish: stuck, or over the turn limit. */
  unfinished: number;
}

export function summarizeSetup(runs: readonly SetupRun[]): GroupSummary {
  const count = (test: (run: SetupRun) => boolean): number => runs.filter(test).length;
  const wins = count((run) => run.outcome === 'won');
  const suffocations = count((run) => run.suffocated);
  return {
    runs: runs.length,
    wins,
    winRate: wilson(wins, runs.length),
    suffocations,
    suffocationRate: wilson(suffocations, runs.length),
    meanTurns: runs.reduce((sum, run) => sum + run.turns, 0) / runs.length,
    unfinished: count((run) => run.outcome === 'stuck' || run.outcome === 'turn-limit'),
  };
}
