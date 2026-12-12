/**
 * Enemy stat table. Values are provisional: balancing happens in Phase 3,
 * once equipment, skills and items exist (docs/SPEC.md, docs/PHASE2_PLAN.md).
 */

export type EnemyKind = 'drone' | 'robot' | 'mutant' | 'hunter';

/** How an enemy notices the player: `sight` = Manhattan range plus line of sight, `path` = walking distance. */
export type SenseMode = 'sight' | 'path';

export const ENEMY_KINDS: readonly EnemyKind[] = ['drone', 'robot', 'mutant', 'hunter'];
export const SENSE_MODES: readonly SenseMode[] = ['sight', 'path'];

export interface EnemyDef {
  /** English name shown in the UI. */
  name: string;
  hp: number;
  attack: number;
  defense: number;
  /** Tiles moved per enemy phase. */
  speed: number;
  /** Attack range in tiles (Manhattan); ranges above 1 also need line of sight. */
  range: number;
  /** Enemy phases an enemy waits after attacking (0 = may attack every phase). */
  cooldown: number;
  senseMode: SenseMode;
  /** `sight`: Manhattan distance. `path`: walking distance. Always a positive integer. */
  senseRange: number;
  /** Experience granted on a kill. Not awarded in Phase 2 (leveling arrives in Phase 3). */
  xpReward: number;
}

export const ENEMY_DEFS: Readonly<Record<EnemyKind, EnemyDef>> = {
  drone: { name: 'Security Drone', hp: 8, attack: 4, defense: 0, speed: 2, range: 4, cooldown: 1, senseMode: 'sight', senseRange: 7, xpReward: 4 },
  robot: { name: 'Combat Robot', hp: 16, attack: 5, defense: 2, speed: 3, range: 1, cooldown: 0, senseMode: 'sight', senseRange: 6, xpReward: 8 },
  mutant: { name: 'Mutant', hp: 10, attack: 4, defense: 0, speed: 5, range: 1, cooldown: 0, senseMode: 'sight', senseRange: 8, xpReward: 6 },
  hunter: { name: 'Hunter', hp: 12, attack: 6, defense: 1, speed: 3, range: 1, cooldown: 0, senseMode: 'path', senseRange: 20, xpReward: 10 },
};

/**
 * Phase 4 special enemies. Kept in their own table so the four ordinary kinds
 * and their stats (D13) stay exactly as they are; they are never drawn by the
 * spawner. Starting values, tuned by the balance process (docs/PHASE4_PLAN.md 3.2, 4.1).
 */
export type SpecialKind = 'guardian' | 'overseer';
export const SPECIAL_ENEMY_KINDS: readonly SpecialKind[] = ['guardian', 'overseer'];

/** Every kind a living enemy can have. */
export type AnyEnemyKind = EnemyKind | SpecialKind;

export const SPECIAL_ENEMY_DEFS: Readonly<Record<SpecialKind, EnemyDef>> = {
  // Step 6 balance (approved 2026-12-12): hp 30 -> 25, attack 7 -> 6, to lower the pre-boss gate.
  // Adjustment package 3 (approved 2026-12-12): defense 3 -> 2, so an unarmed
  // Explorer deals 3 per hit instead of 2 and can reach the boss room more often;
  // hp settled at 25 (package 1 range) to keep the Looter win rate under its cap.
  guardian: { name: 'Elite Guardian', hp: 25, attack: 6, defense: 2, speed: 2, range: 1, cooldown: 0, senseMode: 'sight', senseRange: 6, xpReward: 20 },
  // The boss never moves and has its own phase rules (step 4); speed and range 0 keep it out of the
  // ordinary chase-and-strike logic, `attack` is the phase 1 shot.
  overseer: { name: 'CORE OVERSEER', hp: 90, attack: 8, defense: 3, speed: 0, range: 0, cooldown: 0, senseMode: 'sight', senseRange: 8, xpReward: 0 },
};

export function isSpecialKind(kind: unknown): kind is SpecialKind {
  return typeof kind === 'string' && (SPECIAL_ENEMY_KINDS as readonly string[]).includes(kind);
}

/** The stat row of any enemy kind, ordinary or special. */
export function enemyDef(kind: AnyEnemyKind): EnemyDef {
  return isSpecialKind(kind) ? SPECIAL_ENEMY_DEFS[kind] : ENEMY_DEFS[kind];
}

/** Enemy phases a searching enemy waits on its last-seen tile before giving up. */
export const SEARCH_TURNS = 3;

/** Kinds drawn for the ordinary (non-Hunter) enemies of an enemy room, with their relative weights. */
export type SpawnableKind = Exclude<EnemyKind, 'hunter'>;
export const SPAWN_WEIGHTS: Readonly<Record<SpawnableKind, number>> = { drone: 30, robot: 40, mutant: 30 };

/** Ordinary enemies per enemy room (inclusive). */
export const ENEMIES_PER_ROOM = { min: 1, max: 2 } as const;

/** Exactly this many Hunters per floor, in an enemy room. */
export const HUNTERS_PER_FLOOR = 1;

/** Enemies start at least this many walking steps from the player's start tile... */
export const MIN_SPAWN_DISTANCE = 8;
/** ...or, when no enemy room has a tile that far away, at least this many (whole floor). */
export const RELAXED_SPAWN_DISTANCE = 4;
