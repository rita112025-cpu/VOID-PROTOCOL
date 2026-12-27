import type { SkillId } from './skills';

/**
 * Choices made before a run starts (docs/PHASE5_PLAN.md 4). Ids are stored in
 * saves and in the progress record: only ever add some, never remove or rename.
 * The numbers were measured and approved: docs/BALANCE.md, Phase 5 step 7.
 */
export type DifficultyId = 'standard' | 'hard' | 'extreme';
export type PerkId = 'repair-training' | 'strike-training' | 'pulse-training';
/** Everything that starts locked; the standard difficulty never does. */
export type UnlockId = Exclude<DifficultyId, 'standard'> | PerkId;

export const DIFFICULTY_IDS: readonly DifficultyId[] = ['standard', 'hard', 'extreme'];
export const PERK_IDS: readonly PerkId[] = ['repair-training', 'strike-training', 'pulse-training'];
export const UNLOCK_IDS: readonly UnlockId[] = ['hard', 'extreme', ...PERK_IDS];

export interface RunSetup {
  difficulty: DifficultyId;
  /** At most one; null for none. */
  perk: PerkId | null;
}

/** The game as it was before difficulties existed. */
export const STANDARD_SETUP: Readonly<RunSetup> = { difficulty: 'standard', perk: null };

export interface DifficultyDef {
  name: string;
  /** Applied to the enemies placed at the start, rounded up; enemies that appear later are unchanged. */
  enemyHpMultiplier: number;
  /** Current oxygen at the start; the maximum stays the same. */
  startingOxygen: number;
}

export const DIFFICULTY_DEFS: Readonly<Record<DifficultyId, DifficultyDef>> = {
  standard: { name: '標準', enemyHpMultiplier: 1, startingOxygen: 60 },
  hard: { name: '困難', enemyHpMultiplier: 1.25, startingOxygen: 50 },
  extreme: { name: '極限', enemyHpMultiplier: 1.5, startingOxygen: 40 },
};

export interface PerkDef {
  name: string;
  /** Known at level 1 from the start. */
  skill: SkillId;
  /** The price: current energy at the start; the maximum stays the same. */
  startingEnergy: number;
}

export const PERK_DEFS: Readonly<Record<PerkId, PerkDef>> = {
  'repair-training': { name: '維修專長', skill: 'emergency-repair', startingEnergy: 10 },
  'strike-training': { name: '強襲專長', skill: 'power-strike', startingEnergy: 10 },
  'pulse-training': { name: '脈衝專長', skill: 'pulse-wave', startingEnergy: 15 },
};

export type UnlockRule =
  | { kind: 'win'; difficulty: DifficultyId }
  /** Reached this level in any one run. */
  | { kind: 'level'; level: number }
  | { kind: 'boss' }
  /** Finished this many runs, won or lost. */
  | { kind: 'runs'; count: number };

export const UNLOCK_RULES: Readonly<Record<UnlockId, UnlockRule>> = {
  hard: { kind: 'win', difficulty: 'standard' },
  extreme: { kind: 'win', difficulty: 'hard' },
  'repair-training': { kind: 'level', level: 3 },
  'strike-training': { kind: 'boss' },
  'pulse-training': { kind: 'runs', count: 3 },
};
