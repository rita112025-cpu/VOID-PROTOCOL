/**
 * The full balance run (`npm run balance`, docs/PHASE3_PLAN.md section 8.2):
 * 200 seeds for each bot, plus a weapon comparison. The summary is written to
 * docs/balance/summary.md by vitest itself (toMatchFileSnapshot); after a change
 * of numbers, `npm run balance -- -u` records the new summary.
 *
 * The bots' own quality is asserted first (they must not get stuck), then the
 * balance targets. Phase 4 step 6 wrap-up (approved by the user 2026-12-12):
 * the old D14 "reached the exit room" targets are Phase 3 semantics (the exit
 * is locked until the Boss falls), so they are replaced by the Phase 4 targets
 * measured in step 6 (Looter as the main proxy; Explorer/Fighter are probes).
 * The authoritative targets come from 1,000-5,000-seed measurements. This file
 * plays the same fixed 200 seeds every time, so its result is a deterministic
 * number with no sampling error: it is a regression guard around the measured
 * 200-seed values, not a re-measurement of the target (step 6 review, point 2;
 * tightened with the user's approval 2026-12-12). The Looter level and
 * weapon-spread D14 targets stay.
 */
import { describe, expect, it } from 'vitest';
import { startRun } from '../../src/core/GameEngine';
import type { GameState } from '../../src/core/GameState';
import { ENEMY_KINDS, SPECIAL_ENEMY_DEFS, SPECIAL_ENEMY_KINDS, enemyDef, isSpecialKind } from '../../src/data/enemies';
import { WEAPON_IDS, type WeaponId } from '../../src/data/weapons';
import { BOT_KINDS, type BotKind } from './bots';
import { median, percent, runBot, summarize, type RunOptions, type RunResult } from './simulate';
import { runMeasured, type MeasuredRun } from './step6Baseline';

const SEEDS = Array.from({ length: 200 }, (_, i) => String(i + 1));
/** A bot that gets stuck or runs out of turns more often than this is broken, not the balance. */
const MAX_UNFINISHED_PERCENT = 2;

/**
 * Balance targets. Phase 4 step 6 wrap-up (approved by the user 2026-12-12,
 * docs/BALANCE.md "Phase 4 步驟 6"): main targets for the Looter proxy, plus
 * revised secondary targets (suffocation <= 4%, Explorer boss-room probe
 * floor >= 10%, Fighter win probe floor >= 2%). Those were verified on
 * 1,000-5,000 seeds. The authoritative target is the 1,000-5,000-seed
 * measurement; this file is the 200-seed regression guard, so the three
 * values that sit near their boundary use the target itself as the edge
 * (200-seed values after the step 6 review fix: Looter won 44.5%,
 * suffocated 3.5%, Fighter won 3.5%): a drop of two points in the Looter
 * win rate, or one more suffocation, is now seen. The level and
 * weapon-spread targets are the surviving D14 targets from step 6b.
 */
export const TARGETS = {
  // Phase 4 main targets (step 6): Looter win rate 35-45% at 1,000+ seeds; 44.5% on these 200 seeds, so the
  // guard is 42.5-45% (the upper edge is the authoritative maximum).
  looterWinMinPercent: 42.5,
  looterWinMaxPercent: 45,
  looterBossRoomMinPercent: 65,
  looterGuardianDefeatedMinPercent: 65,
  looterDiedToGuardianMaxPercent: 15,
  // Revised secondary targets (step 6 wrap-up): suffocation <= 4% (3.5% on these 200 seeds).
  looterSuffocatedMaxPercent: 4,
  explorerBossRoomMinPercent: 10,
  // Fighter probe floor >= 2% (3.5% on these 200 seeds).
  fighterWinMinPercent: 2,
  // Surviving D14 targets (step 6b).
  looterAverageLevelMin: 1.9,
  weaponClearSpreadMaxPercent: 30,
} as const;

/** Turn on which each run's starting Guardian fell (null: it never did), recorded while the run is played. */
const guardianKills = new WeakMap<RunResult, number | null>();

/**
 * runBot, also recording when the Guardian the floor started with was defeated: the first step on which it is
 * gone from the enemies while the run is still being played. Never read from the log, which keeps only the last
 * MAX_LOG_ENTRIES lines and would lose an early kill.
 */
function trackedRun(seed: string, bot: BotKind, options: RunOptions = {}): RunResult {
  const start = options.start ?? startRun(seed);
  const guardianId = start.enemies.find((enemy) => enemy.kind === 'guardian')?.id ?? null;
  let killTurn: number | null = null;
  const result = runBot(seed, bot, {
    ...options,
    start,
    onStep: (state) => {
      if (guardianId !== null && killTurn === null && state.status === 'playing' && !state.enemies.some((enemy) => enemy.id === guardianId)) {
        killTurn = state.turn;
      }
      options.onStep?.(state);
    },
  });
  guardianKills.set(result, killTurn);
  return result;
}

const results = new Map<BotKind, RunResult[]>();
for (const bot of BOT_KINDS) results.set(bot, SEEDS.map((seed) => trackedRun(seed, bot)));

/**
 * Phase 4 step 6 wrap-up (approved 2026-12-12): the same 200 seeds played to
 * the real won/lost state with the step 6 measurement runner, for the Phase 4
 * targets (win rate, boss room, Guardian, suffocation) that the exit-room
 * runner above cannot see.
 */
const measured = new Map<BotKind, MeasuredRun[]>();
for (const bot of BOT_KINDS) measured.set(bot, SEEDS.map((seed) => runMeasured(seed, bot)));

function measuredPercent(bot: BotKind, pick: (r: MeasuredRun) => boolean): number {
  const runs = measured.get(bot)!;
  return percent(runs.filter(pick).length, runs.length);
}

function phase4Table(): string {
  const rows = BOT_KINDS.map(
    (bot) =>
      `| ${bot} | ${measuredPercent(bot, (r) => r.outcome === 'won')}% | ${measuredPercent(bot, (r) => r.reachedBossRoom)}% | ${measuredPercent(bot, (r) => r.guardianDefeated)}% | ${measuredPercent(bot, (r) => r.deathCause === 'guardian')}% | ${measuredPercent(bot, (r) => r.deathCause === 'suffocation')}% |`,
  );
  return [
    'Played to the real won/lost state (step 6 measurement runner). Targets: Looter win 35-45%, boss room >= 65%, Guardian defeated >= 65%, died to Guardian <= 15%, suffocated <= 4% (revised); Explorer boss room >= 10% and Fighter win >= 2% are probe floors. Verified on 1,000-5,000 seeds in step 6; this table is the 200-seed snapshot.',
    '',
    '| bot | won | reached boss room | Guardian defeated | died to Guardian | suffocated |',
    '|---|---|---|---|---|---|',
    ...rows,
  ].join('\n');
}

function botTable(): string {
  const rows = BOT_KINDS.map((bot) => {
    const s = summarize(bot, results.get(bot)!);
    const levels = Object.entries(s.levels).map(([level, n]) => `${level}:${n}`).join(' ');
    return `| ${bot} | ${s.runs} | ${percent(s.counts.reached, s.runs)}% | ${percent(s.counts.enemy, s.runs)}% | ${percent(s.counts.suffocation, s.runs)}% | ${percent(s.counts.event, s.runs)}% | ${percent(s.counts.stuck, s.runs)}% | ${percent(s.counts['turn-limit'], s.runs)}% | ${s.turnsMedian} / ${s.turnsP90} | ${s.arrivalOxygenMedian} / ${s.arrivalOxygenP10} | ${s.arrivalHpMedian} | ${levels} | ${s.killsAverage.toFixed(2)} |`;
  });
  return [
    '| bot | runs | reached exit room | lost to enemy | suffocated | lost to event | stuck | turn limit | turns median / p90 | oxygen on arrival median / p10 | HP on arrival median | final levels | kills per run |',
    '|---|---|---|---|---|---|---|---|---|---|---|---|---|',
    ...rows,
  ].join('\n');
}

function pickupTable(): string {
  const counts = new Map<string, number>();
  for (const r of results.get('looter')!) for (const item of r.picked) counts.set(item, (counts.get(item) ?? 0) + 1);
  const rows = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([item, n]) => `| ${item} | ${n} | ${(n / SEEDS.length).toFixed(2)} |`);
  return ['| item (Looter pickups) | total | per run |', '|---|---|---|', ...rows].join('\n');
}

const WEAPON_CASES: Array<WeaponId | null> = [null, ...WEAPON_IDS];

function weaponClearMedians(): Array<{ weapon: WeaponId; median: number }> {
  return WEAPON_IDS.map((weapon) => ({
    weapon,
    median: median(weaponRuns.get(weapon)!.filter((r) => r.clearedOnTurn !== null).map((r) => r.clearedOnTurn!)),
  }));
}
// Phase 4 step 3 (user decision B', 2026-12-11): D14 compares the weapons on floor 1's ordinary enemies, as it did
// before the Guardian existed, so the weapon scenario starts without the special enemies. The Bots table stays the
// real game (Guardian included), and the Guardian has its own report-only section below.
function withoutSpecialEnemies(state: GameState): GameState {
  return { ...state, enemies: state.enemies.filter((enemy) => !isSpecialKind(enemy.kind)) };
}
const weaponRuns = new Map<WeaponId | null, RunResult[]>();
for (const weapon of WEAPON_CASES) {
  weaponRuns.set(weapon, SEEDS.map((seed) => runBot(seed, 'fighter', { weapon, start: withoutSpecialEnemies(startRun(seed)) })));
}

const GUARDIAN_NAME = SPECIAL_ENEMY_DEFS.guardian.name;
/** Full names of every enemy kind, longest first, so a name that starts another one is never matched by mistake. */
const ENEMY_NAMES = [...ENEMY_KINDS, ...SPECIAL_ENEMY_KINDS].map((kind) => enemyDef(kind).name).sort((a, b) => b.length - a.length);

/** The full name of the enemy that hit the player last in this run, or '?' (read from the log, never cut at a space). */
function lastHitBy(r: RunResult): string {
  const hit = [...r.final.log].reverse().find((e) => e.message.includes('攻擊你'));
  return (hit && ENEMY_NAMES.find((name) => hit.message.startsWith(`${name} 攻擊你`))) ?? '?';
}


/** The Fighter with each weapon on the real floor 1, Guardian included (report only, for step 6; no assertion). */
const guardianRuns = new Map<WeaponId | null, RunResult[]>();
for (const weapon of WEAPON_CASES) guardianRuns.set(weapon, SEEDS.map((seed) => trackedRun(seed, 'fighter', { weapon })));

function guardianRow(label: string, runs: RunResult[]): string {
  const kills = runs.map((r) => guardianKills.get(r) ?? null).filter((turn): turn is number => turn !== null);
  const lostToIt = runs.filter((r) => r.outcome === 'enemy' && lastHitBy(r) === GUARDIAN_NAME).length;
  return `| ${label} | ${runs.length} | ${percent(kills.length, runs.length)}% | ${kills.length > 0 ? median(kills) : '-'} | ${percent(lostToIt, runs.length)}% |`;
}

function guardianTable(): string {
  return [
    'Report only (no assertion). Bots as in the Bots table; weapons = the Fighter equipped from the start on the real floor.',
    '',
    '| bot or weapon | runs | Guardian defeated | turn of the kill, median | lost to the Guardian |',
    '|---|---|---|---|---|',
    ...BOT_KINDS.map((bot) => guardianRow(bot, results.get(bot)!)),
    ...WEAPON_CASES.map((weapon) => guardianRow(`fighter + ${weapon ?? '(bare hands)'}`, guardianRuns.get(weapon)!)),
  ].join('\n');
}

function weaponTable(): string {
  const medians = WEAPON_CASES.map((weapon) => {
    const runs = weaponRuns.get(weapon)!;
    const cleared = runs.filter((r) => r.clearedOnTurn !== null).map((r) => r.clearedOnTurn!);
    return { weapon, cleared: cleared.length, median: median(cleared), lost: runs.filter((r) => r.outcome === 'enemy').length };
  });
  const armed = medians.filter((m) => m.weapon !== null).map((m) => m.median);
  const centre = median(armed);
  const rows = medians.map(
    (m) =>
      `| ${m.weapon ?? '(bare hands)'} | ${m.cleared} | ${m.median} | ${m.weapon === null ? '-' : `${Math.round(((m.median - centre) / centre) * 100)}%`} | ${m.lost} |`,
  );
  return [
    `Fighter equipped from the start; median over the armed cases: ${centre}.`,
    '',
    '| weapon | floors cleared | clear turn median | vs. median of weapons | lost to enemy |',
    '|---|---|---|---|---|',
    ...rows,
  ].join('\n');
}

/** Runs that ended without a balance result (stuck, or out of turns): listed apart, never counted as balance. */
function unfinishedTable(): string {
  const rows = BOT_KINDS.flatMap((bot) =>
    results
      .get(bot)!
      .filter((r) => r.outcome === 'stuck' || r.outcome === 'turn-limit')
      .map((r) => `| ${bot} | ${r.seed} | ${r.outcome} | ${r.turns} | ${r.final.player.position.x},${r.final.player.position.y} |`),
  );
  if (rows.length === 0) return 'None.';
  return ['| bot | seed | outcome | turn | player at |', '|---|---|---|---|---|', ...rows].join('\n');
}

/** For a sample of Fighter defeats: what killed it, and what it had left (healing unused = a decision issue). */
function defeatSample(): string {
  const lost = results.get('fighter')!.filter((r) => r.outcome === 'enemy').slice(0, 12);
  const rows = lost.map((r) => {
    const medkits = r.final.player.inventory.find((s) => s.item === 'medkit')?.count ?? 0;
    return `| ${r.seed} | ${r.turns} | ${r.level} | ${r.kills} | ${r.final.player.equipment.weapon ?? '-'} | ${medkits} | ${lastHitBy(r)} | ${r.final.enemies.length} |`;
  });
  return [
    '| seed | turn | level | kills | weapon | Medkits left | last hit by | enemies left |',
    '|---|---|---|---|---|---|---|---|',
    ...rows,
  ].join('\n');
}

describe('balance (Phase 4 step 6 numbers)', () => {
  it('the bots finish their runs: stuck or out of turns at most a small share', () => {
    for (const bot of BOT_KINDS) {
      const s = summarize(bot, results.get(bot)!);
      const unfinished = percent(s.counts.stuck + s.counts['turn-limit'], s.runs);
      expect(unfinished, `${bot}: ${JSON.stringify(s.counts)}`).toBeLessThanOrEqual(MAX_UNFINISHED_PERCENT);
      // Phase 4 step 6 wrap-up (approved 2026-12-12): same check on the
      // measured runs, which play past the exit room to won/lost.
      const measuredUnfinished = measuredPercent(bot, (r) => r.outcome === 'stuck' || r.outcome === 'turn-limit');
      expect(measuredUnfinished, `${bot} measured`).toBeLessThanOrEqual(MAX_UNFINISHED_PERCENT);
    }
  });

  // Phase 4 step 6 wrap-up (approved 2026-12-12): replaces the D14
  // "Looter reaches the exit room >= 70%" assertion; the exit is locked until
  // the Boss falls, so the win rate is the Phase 4 target (35-45% at
  // 1,000+ seeds). These 200 seeds are fixed, so the guard is narrow.
  it('Phase 4: the Looter (main proxy) wins 42.5%..45% of the runs (target 35-45%; 44.5% on these seeds)', () => {
    const won = measuredPercent('looter', (r) => r.outcome === 'won');
    expect(won).toBeGreaterThanOrEqual(TARGETS.looterWinMinPercent);
    expect(won).toBeLessThanOrEqual(TARGETS.looterWinMaxPercent);
  });

  // Phase 4 step 6 wrap-up (approved 2026-12-12): main targets for the
  // pre-Boss gate, replacing the D14 exit-room semantics.
  it('Phase 4: the Looter reaches the boss room and beats the Guardian in at least 65%, and dies to it in at most 15%', () => {
    expect(measuredPercent('looter', (r) => r.reachedBossRoom)).toBeGreaterThanOrEqual(TARGETS.looterBossRoomMinPercent);
    expect(measuredPercent('looter', (r) => r.guardianDefeated)).toBeGreaterThanOrEqual(TARGETS.looterGuardianDefeatedMinPercent);
    expect(measuredPercent('looter', (r) => r.deathCause === 'guardian')).toBeLessThanOrEqual(TARGETS.looterDiedToGuardianMaxPercent);
  });

  // Phase 4 step 6 wrap-up (approved 2026-12-12): revised secondary target,
  // Looter suffocation <= 4% (verified 3.42% on 5,000 seeds); replaces the
  // D14 Explorer-suffocation assertion. The cap is the target itself.
  it('Phase 4: oxygen is pressure, not the main killer: the Looter suffocates in at most 4%', () => {
    expect(measuredPercent('looter', (r) => r.deathCause === 'suffocation')).toBeLessThanOrEqual(TARGETS.looterSuffocatedMaxPercent);
  });

  // Phase 4 step 6 wrap-up (approved 2026-12-12): Explorer is a rush probe;
  // revised target is a boss-room floor, replacing D14 "reaches the exit
  // room in 40%..85%".
  it('Phase 4: the Explorer probe reaches the boss room in at least 10% of the runs', () => {
    expect(measuredPercent('explorer', (r) => r.reachedBossRoom)).toBeGreaterThanOrEqual(TARGETS.explorerBossRoomMinPercent);
  });

  // Phase 4 step 6 wrap-up (approved 2026-12-12): Fighter is a clear-the-floor
  // probe; revised target is a win-rate floor >= 2%, used as is.
  it('Phase 4: the Fighter probe wins at least 2% of the runs', () => {
    expect(measuredPercent('fighter', (r) => r.outcome === 'won')).toBeGreaterThanOrEqual(TARGETS.fighterWinMinPercent);
  });

  it('D14: the Looter ends floor 1 at level 1.9 or more on average', () => {
    const runs = results.get('looter')!;
    const average = runs.reduce((n, r) => n + r.level, 0) / runs.length;
    expect(average).toBeGreaterThanOrEqual(TARGETS.looterAverageLevelMin);
  });

  it('D14: no weapon clears the floor more than 30% faster or slower than the median of the weapons', () => {
    const medians = weaponClearMedians();
    const centre = median(medians.map((m) => m.median));
    for (const m of medians) {
      expect(Math.abs(m.median - centre) / centre, m.weapon).toBeLessThanOrEqual(TARGETS.weaponClearSpreadMaxPercent / 100);
    }
  });

  it('writes the summary to docs/balance/summary.md', async () => {
    const summary = [
      '# Balance summary (generated by `npm run balance`; do not edit by hand)',
      '',
      `Seeds 1..${SEEDS.length}, floor 1, Phase 4 step 6 numbers. "Reached" = walked into the exit room (the exit stays locked until the Boss falls).`,
      '',
      '## Phase 4 targets',
      '',
      phase4Table(),
      '',
      '## Bots',
      '',
      botTable(),
      '',
      '## Weapons',
      '',
      weaponTable(),
      '',
      '## Elite Guardian',
      '',
      guardianTable(),
      '',
      '## Items the Looter picked up',
      '',
      pickupTable(),
      '',
      '## Unfinished runs (bot problems, not balance)',
      '',
      unfinishedTable(),
      '',
      '## Sample of Fighter defeats',
      '',
      defeatSample(),
      '',
    ].join('\n');
    await expect(summary).toMatchFileSnapshot('../../docs/balance/summary.md');
  });
});
