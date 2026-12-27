/**
 * Phase 5 step 7 measurement: difficulties and perks (docs/PHASE5_PLAN.md 7).
 *
 * Report-only and opt-in: runs only with VITE_STEP7_MEASURE=1, asserts no
 * balance target, and prints one STEP7_JSON line with every run.
 *
 *   VITE_STEP7_MEASURE=1 npx vitest run --config vitest.balance.config.ts \
 *     tests/sim/step7-setups.balance.ts
 *
 * Optional: VITE_STEP7_SHARD=i/n plays only every n-th seed, so n processes can
 * share the work; VITE_STEP7_GROUPS=standard,hard+... plays only those groups.
 * VITE_STEP7_PERK_ENERGY=15 tries another starting energy for the perk groups,
 * without changing the game data. VITE_STEP7_FIRST_SEED=5001 starts there, to
 * confirm a choice on seeds that were not used to make it.
 */
import { describe, expect, it } from 'vitest';
import { startRun } from '../../src/core/GameEngine';
import type { GameState } from '../../src/core/GameState';
import { PERK_IDS, type DifficultyId, type PerkId } from '../../src/data/runSetup';
import { applyRunSetup } from '../../src/systems/RunSetup';
import { BOT_KINDS, type BotKind } from './bots';
import { runMeasured } from './step6Baseline';
import type { SetupRun } from './step7Stats';

interface Group {
  name: string;
  difficulty: DifficultyId;
  perk: PerkId | null;
  looterSeeds: number;
}

const PROBE_SEEDS = 1000;
const group = (difficulty: DifficultyId, perk: PerkId | null, looterSeeds: number): Group => ({
  name: perk === null ? difficulty : `${difficulty}+${perk}`,
  difficulty,
  perk,
  looterSeeds,
});
const GROUPS: readonly Group[] = [
  group('standard', null, 5000),
  ...PERK_IDS.map((perk) => group('standard', perk, 5000)),
  group('hard', null, 1000),
  group('extreme', null, 1000),
  ...PERK_IDS.map((perk) => group('extreme', perk, 1000)),
];

const env = import.meta.env as Record<string, string | undefined>;
const [shard = NaN, shards = NaN] = (env.VITE_STEP7_SHARD ?? '0/1').split('/').map(Number);
if (!Number.isInteger(shard) || !Number.isInteger(shards) || shard < 0 || shard >= shards) throw new Error('VITE_STEP7_SHARD must look like 0/8');
const wanted = env.VITE_STEP7_GROUPS?.split(',');
const unknown = wanted?.filter((name) => !GROUPS.some((candidate) => candidate.name === name)) ?? [];
if (unknown.length > 0) throw new Error(`unknown VITE_STEP7_GROUPS: ${unknown.join(', ')}`);
const selected = GROUPS.filter((candidate) => wanted === undefined || wanted.includes(candidate.name));

const perkEnergy = env.VITE_STEP7_PERK_ENERGY === undefined ? null : Number(env.VITE_STEP7_PERK_ENERGY);
if (perkEnergy !== null && (!Number.isInteger(perkEnergy) || perkEnergy < 0 || perkEnergy > 20)) throw new Error('VITE_STEP7_PERK_ENERGY must be 0 to 20');

const firstSeed = Number(env.VITE_STEP7_FIRST_SEED ?? 1);
if (!Number.isInteger(firstSeed) || firstSeed < 1) throw new Error('VITE_STEP7_FIRST_SEED must be a positive integer');

function startState(seed: number, { difficulty, perk }: Group): GameState {
  const state = applyRunSetup(startRun(String(seed)), { difficulty, perk });
  if (perk === null || perkEnergy === null) return state;
  return { ...state, player: { ...state.player, stats: { ...state.player.stats, energy: perkEnergy } } };
}

function play(seed: number, bot: BotKind, candidate: Group): SetupRun {
  const run = runMeasured(String(seed), bot, { start: startState(seed, candidate) });
  return { seed, outcome: run.outcome, suffocated: run.lostReason === 'suffocation', turns: run.turns, skillUses: run.skillUses };
}

describe.skipIf(env.VITE_STEP7_MEASURE !== '1')('step 7 setup measurement (report only)', () => {
  it(
    'plays every group without asserting balance targets',
    () => {
      const results = selected.flatMap((candidate) =>
        BOT_KINDS.map((bot) => {
          const count = bot === 'looter' ? candidate.looterSeeds : PROBE_SEEDS;
          const seeds = Array.from({ length: count }, (_, i) => firstSeed + i).filter((seed) => seed % shards === shard);
          return { group: candidate.name, bot, runs: seeds.map((seed) => play(seed, bot, candidate)) };
        }),
      );
      console.log(`STEP7_JSON=${JSON.stringify(results)}`);
      expect(results).toHaveLength(selected.length * BOT_KINDS.length);
    },
    1_800_000,
  );
});
