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
const MAIN_SEEDS = Array.from({ length: 1000 }, (_, i) => String(i + 1));
const SCENARIO_SEEDS = Array.from({ length: 200 }, (_, i) => String(i + 1));

describe.skipIf(!enabled)('step 6 baseline measurement (report only)', () => {
  it('measures main runs and boss scenarios without asserting balance targets', () => {
    const main: Record<string, MeasuredRun[]> = {};
    for (const bot of BOT_KINDS) main[bot] = MAIN_SEEDS.map((seed) => runMeasured(seed, bot));

    const scenarios: Record<string, MeasuredRun[]> = {};
    for (const loadout of BOSS_SCENARIO_LOADOUTS) {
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
      mainSeeds: '1..1000',
      scenarioSeeds: '1..200',
      mainSummary: Object.fromEntries(Object.entries(main).map(([bot, results]) => [bot, summarizeMeasured(results)])),
      eventSummary: Object.fromEntries(Object.entries(main).map(([bot, results]) => [bot, summarizeEvents(results)])),
      scenarioSummary,
      main,
      scenarios,
    };
    console.log(`STEP6_JSON=${JSON.stringify(payload)}`);
    for (const results of Object.values(main)) expect(results).toHaveLength(MAIN_SEEDS.length);
    for (const results of Object.values(scenarios)) expect(results).toHaveLength(SCENARIO_SEEDS.length);
  });
});
