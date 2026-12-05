import type { Position } from '../core/geometry';
import { ENEMY_DEFS, type EnemyKind, type SenseMode } from '../data/enemies';

export type EnemyAiState = 'idle' | 'chase' | 'search';

export const ENEMY_AI_STATES: readonly EnemyAiState[] = ['idle', 'chase', 'search'];

/** Plain JSON data: part of GameState and of save files. */
export interface Enemy {
  /** Stable and unique; enemies act in ascending id order. */
  id: number;
  kind: EnemyKind;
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
}

/** A fresh enemy at full health, idle, with nothing remembered. */
export function createEnemy(kind: EnemyKind, id: number, position: Position): Enemy {
  const def = ENEMY_DEFS[kind];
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
  };
}
