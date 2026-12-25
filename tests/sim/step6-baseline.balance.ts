/**
 * Phase 4 step 6 baseline measurement (docs/PHASE4_PLAN.md 9.2, 9.3).
 *
 * Report-only and opt-in: it runs only with VITE_STEP6_MEASURE=1, so the
 * regular `npm run balance` keeps its established 200-seed scope and snapshot.
 *
 *   VITE_STEP6_MEASURE=1 npx vitest run --config vitest.balance.config.ts \
 *     tests/sim/step6-baseline.balance.ts
 *
 * Main runs: seeds 1..1000 for each bot, played to the real won/lost state.
 * Boss scenarios: seeds 1..200 for each loadout of plan 9.3, Fighter strategy
 * from the boss-room doorway. Results are printed as one STEP6_JSON line.
 */
import { describe, expect, it } from 'vitest';
import { BOT_KINDS } from './bots';
import {
  BOSS_SCENARIO_LOADOUTS,
  bossScenarioState,
  distribution,
  runMeasured,
  summarizeEvents,
  summarizeMeasured,
  type MeasuredRun,
} from './step6Baseline';

const enabled = import.meta.env.VITE_STEP6_MEASURE === '1';

/**
 * Optional settings (all unset = the original behaviour: 1000 seeds, every bot,
 * boss scenarios, full per-run output):
 *   VITE_STEP6_MAIN_SEEDS=5000   number of main-run seeds, "1".."N"
 *   VITE_STEP6_BOTS=looter       comma-separated bots to run
 *   VITE_STEP6_SCENARIOS=0       skip the boss scenarios
 *   VITE_STEP6_SUMMARY_ONLY=1    print summaries only, not every run
 */
function positiveInteger(raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1) throw new Error(`expected a positive integer, got "${raw}"`);
  return value;
}

const MAIN_SEED_COUNT = positiveInteger(import.meta.env.VITE_STEP6_MAIN_SEEDS, 1000);
const MAIN_SEEDS = Array.from({ length: MAIN_SEED_COUNT }, (_, i) => String(i + 1));
const SCENARIO_SEEDS = Array.from({ length: 200 }, (_, i) => String(i + 1));
const botFilter: string | undefined = import.meta.env.VITE_STEP6_BOTS;
const SELECTED_BOTS = botFilter === undefined || botFilter === '' ? BOT_KINDS : BOT_KINDS.filter((bot) => botFilter.split(',').includes(bot));
if (SELECTED_BOTS.length === 0) throw new Error(`VITE_STEP6_BOTS="${botFilter}" matches none of ${BOT_KINDS.join(', ')}`);
const RUN_SCENARIOS = import.meta.env.VITE_STEP6_SCENARIOS !== '0';
const SUMMARY_ONLY = import.meta.env.VITE_STEP6_SUMMARY_ONLY === '1';

describe.skipIf(!enabled)('step 6 baseline measurement (report only)', () => {
  it('measures main runs and boss scenarios without asserting balance targets', () => {
    const main: Record<string, MeasuredRun[]> = {};
    for (const bot of SELECTED_BOTS) main[bot] = MAIN_SEEDS.map((seed) => runMeasured(seed, bot));

    const scenarios: Record<string, MeasuredRun[]> = {};
    for (const loadout of RUN_SCENARIOS ? BOSS_SCENARIO_LOADOUTS : []) {
      scenarios[loadout.label] = SCENARIO_SEEDS.map((seed) =>
        runMeasured(seed, 'fighter', { start: bossScenarioState(seed, loadout), stopWhenBossDefeated: true }),
      );
    }

    const scenarioSummary: Record<string, unknown> = {};
    for (const [label, results] of Object.entries(scenarios)) {
      const wins = results.filter((result) => result.outcome === 'won');
      scenarioSummary[label] = {
        ...summarizeMeasured(results),
        winTurns: distribution(wins.map((result) => result.turns)),
        winBossKillTurn: distribution(wins.flatMap((result) => (result.bossKillTurn === null ? [] : [result.bossKillTurn]))),
        winHpRemaining: distribution(wins.map((result) => result.finalHp)),
        energySpent: distribution(results.map((result) => result.energySpent)),
        energyRemaining: distribution(results.map((result) => result.finalEnergy)),
      };
    }

    const payload = {
      mainSeeds: `1..${MAIN_SEED_COUNT}`,
      scenarioSeeds: RUN_SCENARIOS ? '1..200' : 'skipped',
      mainSummary: Object.fromEntries(Object.entries(main).map(([bot, results]) => [bot, summarizeMeasured(results)])),
      eventSummary: Object.fromEntries(Object.entries(main).map(([bot, results]) => [bot, summarizeEvents(results)])),
      scenarioSummary,
      ...(SUMMARY_ONLY ? {} : { main, scenarios }),
    };
    console.log(`STEP6_JSON=${JSON.stringify(payload)}`);
    for (const results of Object.values(main)) expect(results).toHaveLength(MAIN_SEEDS.length);
    for (const results of Object.values(scenarios)) expect(results).toHaveLength(SCENARIO_SEEDS.length);
  });
});
