import type { ItemId } from '../data/items';
import type { Enemy } from '../entities/Enemy';
import type { PlayerState } from '../entities/Player';
import type { GameMap } from '../world/GameMap';
import type { Position } from './geometry';

export type GameStatus = 'playing' | 'won' | 'lost';

/** What ended a lost run. Set exactly when the status is 'lost'. */
export type LostReason = 'enemy' | 'suffocation';
export const LOST_REASONS: readonly LostReason[] = ['enemy', 'suffocation'];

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
