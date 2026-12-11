/**
 * The full balance run (`npm run balance`, docs/PHASE3_PLAN.md section 8.2):
 * 200 seeds for each bot, plus a weapon comparison. The summary is written to
 * docs/balance/summary.md by vitest itself (toMatchFileSnapshot); after a change
 * of numbers, `npm run balance -- -u` records the new summary.
 *
 * The bots' own quality is asserted first (they must not get stuck), then the
 * D14 target ranges as approved by the user in step 6b (2026-11-28): two of
 * them were widened then (Explorer up to 85%, Looter level from 2 to 1.9).
 */
import { describe, expect, it } from 'vitest';
import { startRun } from '../../src/core/GameEngine';
import type { GameState } from '../../src/core/GameState';
import { ENEMY_KINDS, SPECIAL_ENEMY_DEFS, SPECIAL_ENEMY_KINDS, enemyDef, isSpecialKind } from '../../src/data/enemies';
import { WEAPON_IDS, type WeaponId } from '../../src/data/weapons';
import { BOT_KINDS, type BotKind } from './bots';
import { median, percent, runBot, summarize, type RunOptions, type RunResult } from './simulate';

const SEEDS = Array.from({ length: 200 }, (_, i) => String(i + 1));
/** A bot that gets stuck or runs out of turns more often than this is broken, not the balance. */
const MAX_UNFINISHED_PERCENT = 2;

/** D14 target ranges (docs/PHASE3_PLAN.md section 8.2, as changed by the user in step 6b). */
export const TARGETS = {
  looterReachedMinPercent: 70,
  explorerReachedMinPercent: 40,
  explorerReachedMaxPercent: 85,
  explorerSuffocatedMaxPercent: 10,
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
    'Report only (no assertion; input for step 6). Bots as in the Bots table; weapons = the Fighter equipped from the start on the real floor.',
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

describe('balance (step 6b numbers)', () => {
  it('the bots finish their runs: stuck or out of turns at most a small share', () => {
    for (const bot of BOT_KINDS) {
      const s = summarize(bot, results.get(bot)!);
      const unfinished = percent(s.counts.stuck + s.counts['turn-limit'], s.runs);
      expect(unfinished, `${bot}: ${JSON.stringify(s.counts)}`).toBeLessThanOrEqual(MAX_UNFINISHED_PERCENT);
    }
  });

  it('D14: the Looter reaches the exit room in at least 70% of the runs', () => {
    const s = summarize('looter', results.get('looter')!);
    expect(percent(s.counts.reached, s.runs)).toBeGreaterThanOrEqual(TARGETS.looterReachedMinPercent);
  });

  it('D14: the Explorer reaches it in 40%..85% (some pressure, not certain death)', () => {
    const s = summarize('explorer', results.get('explorer')!);
    const reached = percent(s.counts.reached, s.runs);
    expect(reached).toBeGreaterThanOrEqual(TARGETS.explorerReachedMinPercent);
    expect(reached).toBeLessThanOrEqual(TARGETS.explorerReachedMaxPercent);
  });

  it('D14: oxygen is pressure, not the main killer: the Explorer suffocates in at most 10%', () => {
    const s = summarize('explorer', results.get('explorer')!);
    expect(percent(s.counts.suffocation, s.runs)).toBeLessThanOrEqual(TARGETS.explorerSuffocatedMaxPercent);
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
      `Seeds 1..${SEEDS.length}, floor 1, step 6b numbers. "Reached" = walked into the exit room (the exit stays locked until Phase 4).`,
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
