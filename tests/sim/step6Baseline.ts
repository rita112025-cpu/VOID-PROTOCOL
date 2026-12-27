/**
 * Phase 4 step 6 baseline measurement (docs/PHASE4_PLAN.md 9.2 and 9.3).
 *
 * This is measurement tooling only. Unlike `simulate.ts`, whose historical
 * outcome stops when a bot enters the exit room, this runner plays a run to
 * the real `won` / `lost` state and records where the run actually ended:
 * boss arrival and activation, phases reached, damage by source, death cause,
 * Guardian outcome, and every event choice with its resource deltas.
 *
 * Damage attribution reads the new log lines of each action. That is exact for
 * the boss, the Guardian, ordinary enemies, events, and suffocation. Summoned
 * and ordinary Security Drones share a log name, so summoned attacks are
 * counted from their cooldown transition (0 -> 1) in the same enemy phase and
 * assigned to the last drone lines, matching ascending-id acting order.
 */
import { applyAction, startRun, type GameAction } from '../../src/core/GameEngine';
import type { BossPhase, GameState } from '../../src/core/GameState';
import { hasGameplayChange } from '../../src/core/stateChange';
import type { EventKind, EventOption } from '../../src/data/events';
import type { WeaponId } from '../../src/data/weapons';
import { getRoom, roomAt, roomContains } from '../../src/world/GameMap';
import { bossDoorway } from '../../src/world/GuardianSpawner';
import { decide, type BotKind } from './bots';
import { REFUSALS_BEFORE_END, STUCK_TURNS, TURN_LIMIT } from './simulate';
import type { SkillId } from '../../src/data/skills';

export type DamageSource =
  | 'ordinary'
  | 'guardian'
  | 'boss-phase-1'
  | 'boss-phase-2'
  | 'boss-phase-2-summon'
  | 'boss-phase-3'
  | 'event'
  | 'suffocation'
  | 'unknown';

export interface EventRecord {
  kind: EventKind;
  option: EventOption;
  hpDelta: number;
  maxHpDelta: number;
  oxygenDelta: number;
  energyDelta: number;
  xpDelta: number;
  levelDelta: number;
  inventoryDelta: number;
  groundDelta: number;
  enemyDelta: number;
  died: boolean;
}

export interface ArrivalStats {
  turn: number;
  hp: number;
  maxHp: number;
  oxygen: number;
  energy: number;
  level: number;
  weapon: WeaponId | null;
}

export interface MeasuredRun {
  seed: string;
  bot: BotKind;
  outcome: 'won' | 'lost' | 'stuck' | 'turn-limit';
  lostReason: GameState['lostReason'];
  deathCause: DamageSource | 'none';
  turns: number;
  level: number;
  kills: number;
  enteredExitRoom: boolean;
  reachedBossRoom: boolean;
  bossActivated: boolean;
  bossDefeated: boolean;
  bossPhaseReached: BossPhase | 0;
  bossHpRemaining: number | null;
  bossFightTurns: number | null;
  phaseTurns: Record<BossPhase, number>;
  guardianDefeated: boolean;
  guardianKillTurn: number | null;
  bossKillTurn: number | null;
  arrival: ArrivalStats | null;
  activation: ArrivalStats | null;
  damageTaken: number;
  healing: number;
  energySpent: number;
  energyGained: number;
  /** How often each skill was used successfully; skills never used are absent. */
  skillUses: Partial<Record<SkillId, number>>;
  damageBySource: Record<DamageSource, number>;
  /** Boss shots/melee/blasts plus summoned-drone hits. */
  bossDamageTaken: number;
  finalWeapon: WeaponId | null;
  finalHp: number;
  finalOxygen: number;
  finalEnergy: number;
  events: EventRecord[];
}

export interface MeasureOptions {
  start?: GameState;
  weapon?: WeaponId | null;
  /** Boss scenarios stop when the boss falls, so the trip to the exit adds no event or oxygen noise. */
  stopWhenBossDefeated?: boolean;
}

const emptyDamage = (): Record<DamageSource, number> => ({
  ordinary: 0,
  guardian: 0,
  'boss-phase-1': 0,
  'boss-phase-2': 0,
  'boss-phase-2-summon': 0,
  'boss-phase-3': 0,
  event: 0,
  suffocation: 0,
  unknown: 0,
});

function newLogLines(before: GameState, after: GameState): string[] {
  const counts = new Map<string, number>();
  for (const entry of before.log) {
    const key = `${entry.turn}|${entry.message}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const lines: string[] = [];
  for (const entry of after.log) {
    const key = `${entry.turn}|${entry.message}`;
    const count = counts.get(key) ?? 0;
    if (count > 0) counts.set(key, count - 1);
    else lines.push(entry.message);
  }
  return lines;
}

function damageFromLine(line: string): number | null {
  const match = /(?:造成|受到|缺氧受到) (\d+) 點傷害/.exec(line);
  return match === null ? null : Number(match[1]);
}

function arrivalStats(state: GameState): ArrivalStats {
  const { stats } = state.player;
  return {
    turn: state.turn,
    hp: stats.hp,
    maxHp: stats.maxHp,
    oxygen: stats.oxygen,
    energy: stats.energy,
    level: stats.level,
    weapon: state.player.equipment.weapon,
  };
}

function progressKey(state: GameState, visited: Set<string>): string {
  const { player } = state;
  visited.add(`${player.position.x},${player.position.y}`);
  return JSON.stringify([
    visited.size,
    state.enemies.map((enemy) => [enemy.id, enemy.hp, enemy.guard?.active ?? null, enemy.guard?.actions ?? null]),
    state.boss,
    state.bossEncounter,
    state.events.map((event) => event.resolved),
    player.inventory,
    player.equipment,
    player.skills,
    player.stats.level,
  ]);
}

export function runMeasured(seed: string, bot: BotKind, options: MeasureOptions = {}): MeasuredRun {
  let state = options.start ?? startRun(seed);
  if (options.weapon !== undefined) {
    state = { ...state, player: { ...state.player, equipment: { ...state.player.equipment, weapon: options.weapon } } };
  }
  const guardianId = state.enemies.find((enemy) => enemy.kind === 'guardian')?.id ?? null;
  const damageBySource = emptyDamage();
  const events: EventRecord[] = [];
  const phaseTurnKeys = new Set<string>();
  let kills = 0;
  let damageTaken = 0;
  let healing = 0;
  let energySpent = 0;
  let energyGained = 0;
  const skillUses: MeasuredRun['skillUses'] = {};
  let enteredExitRoom = false;
  let reachedBossRoom = false;
  let bossActivated = false;
  let activationTurn: number | null = null;
  let arrival: ArrivalStats | null = null;
  let activation: ArrivalStats | null = null;
  let bossPhaseReached: BossPhase | 0 = 0;
  let guardianKillTurn: number | null = null;
  let bossKillTurn: number | null = null;
  let deathCause: DamageSource | 'none' = 'none';
  let refusals = 0;
  const visited = new Set<string>();
  let lastKey = progressKey(state, visited);
  let lastProgressTurn = state.turn;
  let outcome: MeasuredRun['outcome'] | null = null;

  const observe = (current: GameState): void => {
    if (roomAt(current.map, current.player.position)?.id === current.map.exitRoomId) enteredExitRoom = true;
    const bossRoom = getRoom(current.map, current.map.bossRoomId);
    if (roomContains(bossRoom, current.player.position)) {
      reachedBossRoom = true;
      arrival ??= arrivalStats(current);
    }
    if (current.boss !== null) {
      bossPhaseReached = Math.max(bossPhaseReached, current.boss.phase) as BossPhase;
      if (!current.boss.dormant) {
        bossActivated = true;
        activationTurn ??= current.turn;
        activation ??= arrivalStats(current);
        phaseTurnKeys.add(`${current.boss.phase}:${current.turn}`);
      }
    }
    if (current.bossEncounter === 'defeated') bossActivated = true;
  };
  observe(state);

  while (outcome === null) {
    observe(state);
    const action: GameAction = refusals >= REFUSALS_BEFORE_END ? { type: 'endTurn' } : decide(state, bot);
    const before = state;
    state = applyAction(state, action);
    refusals = hasGameplayChange(before, state) ? 0 : refusals + 1;
    if (action.type === 'useSkill' && refusals === 0) skillUses[action.skill] = (skillUses[action.skill] ?? 0) + 1;
    observe(state);

    const hpDelta = state.player.stats.hp - before.player.stats.hp;
    const energyDelta = state.player.stats.energy - before.player.stats.energy;
    if (hpDelta > 0) healing += hpDelta;
    if (energyDelta < 0) energySpent += -energyDelta;
    if (energyDelta > 0) energyGained += energyDelta;

    if (action.type === 'chooseEvent' && before.pendingEvent !== null) {
      const inventoryCount = (s: GameState) => s.player.inventory.reduce((n, slot) => n + slot.count, 0);
      events.push({
        kind: before.pendingEvent.kind,
        option: action.option,
        hpDelta,
        maxHpDelta: state.player.stats.maxHp - before.player.stats.maxHp,
        oxygenDelta: state.player.stats.oxygen - before.player.stats.oxygen,
        energyDelta,
        xpDelta: state.player.stats.experience - before.player.stats.experience,
        levelDelta: state.player.stats.level - before.player.stats.level,
        inventoryDelta: inventoryCount(state) - inventoryCount(before),
        groundDelta: state.groundItems.length - before.groundItems.length,
        enemyDelta: state.enemies.length - before.enemies.length,
        died: state.status === 'lost' && state.lostReason === 'event',
      });
    }

    if (hpDelta < 0) {
      damageTaken += -hpDelta;
      const lines = newLogLines(before, state).filter((line) => damageFromLine(line) !== null);
      const droneLines = lines.filter((line) => line.startsWith('Security Drone 攻擊你')).length;
      const summonedAttacks = before.enemies.filter(
        (enemy) =>
          enemy.summoned &&
          enemy.cooldownLeft === 0 &&
          (state.enemies.find((candidate) => candidate.id === enemy.id)?.cooldownLeft ?? 0) > 0,
      ).length;
      let droneSeen = 0;
      let attributed = 0;
      let lastSource: DamageSource = 'unknown';
      for (const line of lines) {
        const amount = damageFromLine(line)!;
        let source: DamageSource;
        if (line.includes('CORE OVERSEER')) {
          source = `boss-phase-${before.boss?.phase ?? 1}` as DamageSource;
        } else if (line.startsWith('Elite Guardian 攻擊你')) {
          source = 'guardian';
        } else if (line.startsWith('Security Drone 攻擊你')) {
          droneSeen += 1;
          source = droneSeen > droneLines - summonedAttacks ? 'boss-phase-2-summon' : 'ordinary';
        } else if (line.includes('缺氧')) {
          source = 'suffocation';
        } else if (action.type === 'chooseEvent') {
          source = 'event';
        } else {
          source = 'ordinary';
        }
        damageBySource[source] += amount;
        attributed += amount;
        lastSource = source;
      }
      if (attributed < -hpDelta) {
        damageBySource.unknown += -hpDelta - attributed;
        lastSource = 'unknown';
      }
      if (state.status === 'lost') deathCause = lastSource;
    }

    const bossJustDefeated = before.bossEncounter !== 'defeated' && state.bossEncounter === 'defeated';
    if (bossJustDefeated) bossKillTurn = state.turn;
    if (action.type === 'attack' || action.type === 'useSkill') {
      const afterIds = new Set(state.enemies.map((enemy) => enemy.id));
      kills += before.enemies.filter(
        (enemy) => enemy.kind !== 'overseer' && !afterIds.has(enemy.id) && !(bossJustDefeated && enemy.summoned),
      ).length;
    }
    if (
      guardianId !== null &&
      guardianKillTurn === null &&
      state.status !== 'lost' &&
      !state.enemies.some((enemy) => enemy.id === guardianId)
    ) {
      guardianKillTurn = state.turn;
    }

    const key = progressKey(state, visited);
    if (key !== lastKey) {
      lastKey = key;
      lastProgressTurn = state.turn;
    }
    if (state.status === 'won' || (options.stopWhenBossDefeated === true && state.bossEncounter === 'defeated')) outcome = 'won';
    else if (state.status === 'lost') outcome = 'lost';
    else if (refusals > REFUSALS_BEFORE_END) outcome = 'stuck';
    else if (state.turn - lastProgressTurn >= STUCK_TURNS) outcome = 'stuck';
    else if (state.turn >= TURN_LIMIT) outcome = 'turn-limit';
  }

  if (state.lostReason === 'event') deathCause = 'event';
  if (state.lostReason === 'suffocation') deathCause = 'suffocation';
  const phaseTurns: Record<BossPhase, number> = { 1: 0, 2: 0, 3: 0 };
  for (const key of phaseTurnKeys) phaseTurns[Number(key.split(':')[0]) as BossPhase] += 1;
  const boss = state.enemies.find((enemy) => enemy.kind === 'overseer');
  const bossDamageTaken =
    damageBySource['boss-phase-1'] +
    damageBySource['boss-phase-2'] +
    damageBySource['boss-phase-2-summon'] +
    damageBySource['boss-phase-3'];

  return {
    seed,
    bot,
    outcome,
    lostReason: state.lostReason,
    deathCause,
    turns: state.turn,
    level: state.player.stats.level,
    kills,
    enteredExitRoom,
    reachedBossRoom,
    bossActivated,
    bossDefeated: state.bossEncounter === 'defeated',
    bossPhaseReached,
    bossHpRemaining: boss?.hp ?? null,
    bossFightTurns: activationTurn === null ? null : (bossKillTurn ?? state.turn) - activationTurn + 1,
    phaseTurns,
    guardianDefeated: guardianKillTurn !== null,
    guardianKillTurn,
    bossKillTurn,
    arrival,
    activation,
    damageTaken,
    healing,
    energySpent,
    energyGained,
    skillUses,
    damageBySource,
    bossDamageTaken,
    finalWeapon: state.player.equipment.weapon,
    finalHp: state.player.stats.hp,
    finalOxygen: state.player.stats.oxygen,
    finalEnergy: state.player.stats.energy,
    events,
  };
}

export interface BossScenarioLoadout {
  label: string;
  weapon: WeaponId | null;
  chip?: 'critical-chance';
  powerStrikeLevel?: 3;
}

/**
 * Plan 9.3 scenario: a fresh level-1 Fighter at the boss-room doorway, full
 * HP/oxygen/energy, no armor, items, or skills except the loadout under test.
 * Ordinary enemies and the Guardian are removed so the numbers isolate the
 * boss fight; the boss starts dormant exactly as in a real run.
 */
export function bossScenarioState(seed: string, loadout: BossScenarioLoadout): GameState {
  const run = startRun(seed);
  const doorway = bossDoorway(run.map) ?? run.player.position;
  return {
    ...run,
    enemies: run.enemies.filter((enemy) => enemy.kind === 'overseer'),
    player: {
      ...run.player,
      position: doorway,
      movesLeft: run.player.stats.movement,
      attacksLeft: loadout.weapon === 'assault-rifle' ? 2 : 1,
      itemUsesLeft: 1,
      equipment: { weapon: loadout.weapon, armor: null, chip: loadout.chip ?? null },
      inventory: [],
      skills: loadout.powerStrikeLevel === undefined ? [] : [{ id: 'power-strike', level: loadout.powerStrikeLevel }],
      skillPicks: 0,
      skillOffer: null,
      effects: [],
    },
  };
}

export const BOSS_SCENARIO_LOADOUTS: readonly BossScenarioLoadout[] = [
  { label: 'bare-hands', weapon: null },
  { label: 'plasma-pistol', weapon: 'plasma-pistol' },
  { label: 'assault-rifle', weapon: 'assault-rifle' },
  { label: 'energy-blade', weapon: 'energy-blade' },
  { label: 'railgun', weapon: 'railgun' },
  { label: 'railgun+power-strike-3', weapon: 'railgun', powerStrikeLevel: 3 },
  { label: 'assault-rifle+critical-chance', weapon: 'assault-rifle', chip: 'critical-chance' },
];

export interface Distribution {
  n: number;
  min: number | null;
  p10: number | null;
  median: number | null;
  p90: number | null;
  max: number | null;
  mean: number | null;
}

export function distribution(values: readonly number[]): Distribution {
  if (values.length === 0) return { n: 0, min: null, p10: null, median: null, p90: null, max: null, mean: null };
  const sorted = [...values].sort((a, b) => a - b);
  const quantile = (q: number) => sorted[Math.min(sorted.length - 1, Math.floor(q * (sorted.length - 1)))]!;
  return {
    n: values.length,
    min: sorted[0]!,
    p10: quantile(0.1),
    median: quantile(0.5),
    p90: quantile(0.9),
    max: sorted[sorted.length - 1]!,
    mean: values.reduce((sum, value) => sum + value, 0) / values.length,
  };
}

function countBy<T extends string | number>(values: readonly T[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const value of values) counts[String(value)] = (counts[String(value)] ?? 0) + 1;
  return counts;
}

export function summarizeMeasured(results: readonly MeasuredRun[]): Record<string, unknown> {
  const activated = results.filter((result) => result.bossActivated);
  const damageTotals = emptyDamage();
  for (const result of results) {
    for (const source of Object.keys(damageTotals) as DamageSource[]) damageTotals[source] += result.damageBySource[source];
  }
  return {
    runs: results.length,
    outcomes: countBy(results.map((result) => result.outcome)),
    deathCauses: countBy(results.filter((result) => result.outcome === 'lost').map((result) => result.deathCause)),
    enteredExitRoom: results.filter((result) => result.enteredExitRoom).length,
    reachedBossRoom: results.filter((result) => result.reachedBossRoom).length,
    bossActivated: activated.length,
    bossDefeated: results.filter((result) => result.bossDefeated).length,
    guardianDefeated: results.filter((result) => result.guardianDefeated).length,
    guardianKillTurn: distribution(
      results.flatMap((result) => (result.guardianKillTurn === null ? [] : [result.guardianKillTurn])),
    ),
    bossPhaseReached: countBy(activated.map((result) => result.bossPhaseReached)),
    turns: distribution(results.map((result) => result.turns)),
    bossFightTurns: distribution(activated.flatMap((result) => (result.bossFightTurns === null ? [] : [result.bossFightTurns]))),
    phaseTurnsMean: {
      1: activated.reduce((sum, result) => sum + result.phaseTurns[1], 0) / Math.max(1, activated.length),
      2: activated.reduce((sum, result) => sum + result.phaseTurns[2], 0) / Math.max(1, activated.length),
      3: activated.reduce((sum, result) => sum + result.phaseTurns[3], 0) / Math.max(1, activated.length),
    },
    arrivalHp: distribution(results.flatMap((result) => (result.arrival === null ? [] : [result.arrival.hp]))),
    arrivalOxygen: distribution(results.flatMap((result) => (result.arrival === null ? [] : [result.arrival.oxygen]))),
    arrivalEnergy: distribution(results.flatMap((result) => (result.arrival === null ? [] : [result.arrival.energy]))),
    arrivalLevel: distribution(results.flatMap((result) => (result.arrival === null ? [] : [result.arrival.level]))),
    weaponAtArrival: countBy(results.flatMap((result) => (result.arrival === null ? [] : [result.arrival.weapon ?? 'bare-hands']))),
    bossDamageTaken: distribution(activated.map((result) => result.bossDamageTaken)),
    bossDamageZero: activated.filter((result) => result.bossDamageTaken === 0).length,
    damageTaken: distribution(results.map((result) => result.damageTaken)),
    damageTotals,
    finalLevels: countBy(results.map((result) => result.level)),
    finalLevelMean: results.reduce((sum, result) => sum + result.level, 0) / Math.max(1, results.length),
    killsMean: results.reduce((sum, result) => sum + result.kills, 0) / Math.max(1, results.length),
  };
}

export function summarizeEvents(results: readonly MeasuredRun[]): Record<string, unknown> {
  const groups = new Map<string, EventRecord[]>();
  for (const result of results) {
    for (const event of result.events) {
      const key = `${event.kind}:${event.option}`;
      groups.set(key, [...(groups.get(key) ?? []), event]);
    }
  }
  const summary: Record<string, unknown> = {};
  for (const [key, records] of [...groups.entries()].sort()) {
    const mean = (pick: (record: EventRecord) => number) =>
      records.reduce((sum, record) => sum + pick(record), 0) / records.length;
    summary[key] = {
      n: records.length,
      deaths: records.filter((record) => record.died).length,
      hpDeltaMean: mean((record) => record.hpDelta),
      hpLossRuns: records.filter((record) => record.hpDelta < 0).length,
      hpGainRuns: records.filter((record) => record.hpDelta > 0).length,
      maxHpDeltaMean: mean((record) => record.maxHpDelta),
      oxygenDeltaMean: mean((record) => record.oxygenDelta),
      energyDeltaMean: mean((record) => record.energyDelta),
      xpDeltaMean: mean((record) => record.xpDelta),
      levelDeltaMean: mean((record) => record.levelDelta),
      inventoryDeltaMean: mean((record) => record.inventoryDelta),
      groundDeltaMean: mean((record) => record.groundDelta),
      enemyDeltaMean: mean((record) => record.enemyDelta),
    };
  }
  return summary;
}
