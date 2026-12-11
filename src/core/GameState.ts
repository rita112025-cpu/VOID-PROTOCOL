import type { EventKind } from '../data/events';
import type { ItemId } from '../data/items';
import type { Enemy } from '../entities/Enemy';
import type { PlayerState } from '../entities/Player';
import type { GameMap } from '../world/GameMap';
import type { Position } from './geometry';

export type GameStatus = 'playing' | 'won' | 'lost';

/** What ended a lost run. Set exactly when the status is 'lost'. */
export type LostReason = 'enemy' | 'suffocation' | 'event';
export const LOST_REASONS: readonly LostReason[] = ['enemy', 'suffocation', 'event'];

/** The event placed in one event room of the current floor. */
export interface FloorEvent {
  roomId: number;
  kind: EventKind;
  /** Set once the player has made a choice; a resolved room never triggers again. */
  resolved: boolean;
}

/** The event waiting for the player's choice; while set, only choosing an option is allowed. */
export interface PendingEvent {
  roomId: number;
  kind: EventKind;
}

export type BossPhase = 1 | 2 | 3;

/** The final boss of the floor while it is on the map (docs/PHASE4_PLAN.md 4). */
export interface BossState {
  /** Id of the `overseer` enemy. */
  enemyId: number;
  phase: BossPhase;
  /** Tiles locked by the phase 1 and 2 cross, or null. */
  telegraph: Position[] | null;
  summonTimer: number;
  overloadTimer: number;
  /** A boss placed at the start of a run waits until the player comes close. */
  dormant: boolean;
}

/**
 * Where the floor's boss fight stands. 'none': no boss on this floor (a bare
 * `createNewGame` floor). 'pending': not on the map yet, spawned later (saves
 * migrated from v3). 'spawned': on the map, see `boss`. 'defeated': beaten.
 */
export type BossEncounter = 'none' | 'pending' | 'spawned' | 'defeated';
export const BOSS_ENCOUNTERS: readonly BossEncounter[] = ['none', 'pending', 'spawned', 'defeated'];

/** An item lying on the floor of the current level. */
export interface GroundItem {
  /** Unique within the level, ascending in the list. */
  id: number;
  item: ItemId;
  position: Position;
}

export interface LogEntry {
  turn: number;
  message: string;
}

/** The complete run state. Plain JSON-compatible data, no class instances. */
export interface GameState {
  seed: string;
  floor: number;
  maxFloors: number;
  map: GameMap;
  player: PlayerState;
  /** Living enemies on the current floor, in ascending id order. */
  enemies: Enemy[];
  /** Next id to hand out to a new enemy (spawns now, summons later); always above every existing id. */
  nextEnemyId: number;
  /** Items on the floor of the current level, in ascending id order. */
  groundItems: GroundItem[];
  /** Next id to hand out to a ground item; always above every existing id. */
  nextItemId: number;
  turn: number;
  status: GameStatus;
  /** Why the run was lost; null unless `status` is 'lost'. */
  lostReason: LostReason | null;
  /** Whether the boss of the current floor is defeated; the exit stays locked until then. */
  floorBossDefeated: boolean;
  /** Events of the current floor, one per event room. */
  events: FloorEvent[];
  pendingEvent: PendingEvent | null;
  boss: BossState | null;
  bossEncounter: BossEncounter;
  /**
   * Current state of the run's PRNG (see RandomGenerator.getState). Game logic
   * must restore it with RandomGenerator.fromState, draw, and write it back,
   * so a loaded save continues the exact same random sequence.
   */
  rngState: number;
  log: LogEntry[];
}

export const MAX_LOG_ENTRIES = 50;

export function appendLog(state: GameState, message: string): LogEntry[] {
  return [...state.log, { turn: state.turn, message }].slice(-MAX_LOG_ENTRIES);
}
