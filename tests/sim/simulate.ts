/**
 * Runs the balance bots on real floors and measures what happens. Test tooling
 * only; no describe/it here (the test files decide what to run and check).
 */
import { applyAction, startRun } from '../../src/core/GameEngine';
import type { GameState, LostReason } from '../../src/core/GameState';
import { hasGameplayChange } from '../../src/core/stateChange';
import type { ItemId } from '../../src/data/items';
import type { WeaponId } from '../../src/data/weapons';
import { roomAt } from '../../src/world/GameMap';
import { decide, type BotKind } from './bots';

/** Turns after which a run is cut off (it does not count as a balance result). */
export const TURN_LIMIT = 400;
/** Turns in a row without any gameplay change except the turn itself, after which a bot counts as stuck. */
export const STUCK_TURNS = 20;
/** Refused actions in a row after which the bot ends its turn instead. */
export const REFUSALS_BEFORE_END = 3;

export type Outcome = 'reached' | LostReason | 'stuck' | 'turn-limit';

export interface RunResult {
  seed: string;
  bot: BotKind;
  outcome: Outcome;
  turns: number;
  hp: number;
  maxHp: number;
  oxygen: number;
  level: number;
  kills: number;
  /** Turn on which the last enemy of the floor fell, or null. */
  clearedOnTurn: number | null;
  picked: ItemId[];
  final: GameState;
}

export interface RunOptions {
  /** Equip this weapon from the start (weapon comparison). */
  weapon?: WeaponId | null;
  /** Start from this state instead of `startRun(seed)` (hand-made scenarios in the bot tests). */
  start?: GameState;
  /** Called after every action, for checks such as "every state is savable". */
  onStep?: (state: GameState) => void;
}

function inExitRoom(state: GameState): boolean {
  return roomAt(state.map, state.player.position)?.id === state.map.exitRoomId;
}

/**
 * What counts as progress for the stuck check: stepping on a tile not visited
 * before, hurting or defeating an enemy, or a change of inventory, equipment or
 * skills. Enemies walking around or oxygen draining do not count.
 */
function progressKey(state: GameState, visited: Set<string>): string {
  const { player } = state;
  visited.add(`${player.position.x},${player.position.y}`);
  const enemyHp = state.enemies.reduce((n, e) => n + e.hp, 0);
  return JSON.stringify([visited.size, enemyHp, state.enemies.length, player.inventory, player.equipment, player.skills]);
}

export function runBot(seed: string, bot: BotKind, options: RunOptions = {}): RunResult {
  let state = options.start ?? startRun(seed);
  if (options.weapon !== undefined) state = { ...state, player: { ...state.player, equipment: { ...state.player.equipment, weapon: options.weapon } } };
  const startEnemies = state.enemies.length;
  let kills = 0;
  let clearedOnTurn: number | null = null;
  const picked: ItemId[] = [];
  let refusals = 0;
  const visited = new Set<string>();
  let lastKey = progressKey(state, visited);
  let lastProgressTurn = state.turn;
  let outcome: Outcome | null = null;

  while (outcome === null) {
    const action = refusals >= REFUSALS_BEFORE_END ? ({ type: 'endTurn' } as const) : decide(state, bot);
    const before = state;
    state = applyAction(state, action);
    options.onStep?.(state);
    refusals = hasGameplayChange(before, state) ? 0 : refusals + 1;

    kills += before.enemies.length - state.enemies.length > 0 ? before.enemies.length - state.enemies.length : 0;
    if (clearedOnTurn === null && startEnemies > 0 && state.enemies.length === 0) clearedOnTurn = state.turn;
    const gotNow = state.player.inventory.reduce((n, s) => n + s.count, 0) - before.player.inventory.reduce((n, s) => n + s.count, 0);
    if (gotNow > 0 && action.type === 'move') {
      for (const g of before.groundItems) if (!state.groundItems.some((h) => h.id === g.id)) picked.push(g.item);
    }

    const key = progressKey(state, visited);
    if (key !== lastKey) {
      lastKey = key;
      lastProgressTurn = state.turn;
    }
    if (state.status === 'lost') outcome = state.lostReason ?? 'enemy';
    else if (inExitRoom(state)) outcome = 'reached';
    // Even the forced endTurn was refused (a pending event or skill choice the bot keeps answering wrongly):
    // the turn can never advance, so the turn-based checks below would never fire.
    else if (refusals > REFUSALS_BEFORE_END) outcome = 'stuck';
    else if (state.turn - lastProgressTurn >= STUCK_TURNS) outcome = 'stuck';
    else if (state.turn >= TURN_LIMIT) outcome = 'turn-limit';
  }
  const { stats } = state.player;
  return {
    seed,
    bot,
    outcome,
    turns: state.turn,
    hp: stats.hp,
    maxHp: stats.maxHp,
    oxygen: stats.oxygen,
    level: stats.level,
    kills,
    clearedOnTurn,
    picked,
    final: state,
  };
}

function quantile(values: number[], q: number): number {
  if (values.length === 0) return NaN;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(q * (sorted.length - 1)))]!;
}

export const median = (values: number[]) => quantile(values, 0.5);
export const p90 = (values: number[]) => quantile(values, 0.9);
export const p10 = (values: number[]) => quantile(values, 0.1);

export interface BotSummary {
  bot: BotKind;
  runs: number;
  counts: Record<Outcome, number>;
  turnsMedian: number;
  turnsP90: number;
  arrivalOxygenMedian: number;
  arrivalOxygenP10: number;
  arrivalHpMedian: number;
  levels: Record<number, number>;
  killsAverage: number;
}

export function summarize(bot: BotKind, results: RunResult[]): BotSummary {
  // Phase 4: LostReason gained 'event' (step 2: printed as its own column of the summary table).
  const counts: Record<Outcome, number> = { reached: 0, enemy: 0, suffocation: 0, event: 0, stuck: 0, 'turn-limit': 0 };
  for (const r of results) counts[r.outcome] += 1;
  const arrived = results.filter((r) => r.outcome === 'reached');
  const levels: Record<number, number> = {};
  for (const r of results) levels[r.level] = (levels[r.level] ?? 0) + 1;
  return {
    bot,
    runs: results.length,
    counts,
    turnsMedian: median(results.map((r) => r.turns)),
    turnsP90: p90(results.map((r) => r.turns)),
    arrivalOxygenMedian: median(arrived.map((r) => r.oxygen)),
    arrivalOxygenP10: p10(arrived.map((r) => r.oxygen)),
    arrivalHpMedian: median(arrived.map((r) => r.hp)),
    levels,
    killsAverage: results.reduce((n, r) => n + r.kills, 0) / Math.max(1, results.length),
  };
}

export const percent = (part: number, whole: number) => (whole === 0 ? 0 : Math.round((part / whole) * 1000) / 10);
