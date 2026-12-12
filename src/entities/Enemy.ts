import type { Position } from '../core/geometry';
import { enemyDef, type AnyEnemyKind, type SenseMode } from '../data/enemies';

export type EnemyAiState = 'idle' | 'chase' | 'search';

export const ENEMY_AI_STATES: readonly EnemyAiState[] = ['idle', 'chase', 'search'];

/**
 * Waking actions a Guardian takes between two defensive stances.
 * Step 6 balance (approved 2026-12-12): 3 -> 4, less stance waiting at the pre-boss gate.
 */
export const GUARD_CYCLE = 4;

/**
 * The Elite Guardian's defensive stance: `actions` counts its waking actions since
 * the last stance (0 to GUARD_CYCLE - 1); `active` is true from the stance until
 * its next enemy phase, and only right after a stance (so `actions` is 0 then).
 */
export interface GuardStance {
  actions: number;
  active: boolean;
}

/** Plain JSON data: part of GameState and of save files. */
export interface Enemy {
  /** Stable and unique; enemies act in ascending id order. */
  id: number;
  kind: AnyEnemyKind;
  position: Position;
  hp: number;
  maxHp: number;
  attack: number;
  defense: number;
  speed: number;
  range: number;
  cooldown: number;
  cooldownLeft: number;
  senseMode: SenseMode;
  senseRange: number;
  aiState: EnemyAiState;
  /** Where the player was last seen; required whenever `aiState` is not `idle`. */
  lastSeen: Position | null;
  searchTurnsLeft: number;
  /** Called in by the boss: gives no experience and drops nothing. */
  summoned: boolean;
  /** Only the Guardian has this key; every other kind must not have it at all (not even as undefined). */
  guard?: GuardStance;
}

/** A fresh enemy at full health, idle, with nothing remembered. */
export function createEnemy(kind: AnyEnemyKind, id: number, position: Position): Enemy {
  const def = enemyDef(kind);
  return {
    id,
    kind,
    position: { ...position },
    hp: def.hp,
    maxHp: def.hp,
    attack: def.attack,
    defense: def.defense,
    speed: def.speed,
    range: def.range,
    cooldown: def.cooldown,
    cooldownLeft: 0,
    senseMode: def.senseMode,
    senseRange: def.senseRange,
    aiState: 'idle',
    lastSeen: null,
    searchTurnsLeft: 0,
    summoned: false,
    ...(kind === 'guardian' ? { guard: { actions: 0, active: false } } : {}),
  };
}
