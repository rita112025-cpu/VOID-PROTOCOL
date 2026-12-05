/**
 * Central tuning constants for survival and growth (docs/PHASE3_PLAN.md).
 * Starting values; the balancing step adjusts them. Nothing in the save
 * validation refers to this file: saves use their own wide, stable limits.
 *
 * Step 1 only holds the data; the engine starts reading these in later steps.
 */

export const INVENTORY_CAPACITY = 8;
export const STACK_LIMIT = 9;

export const OXYGEN_DRAIN_PER_TURN = 1;
/** HP lost per turn while oxygen is 0; ignores defense and shields. */
export const SUFFOCATION_DAMAGE = 2;

export const MAX_LEVEL = 6;
/** Experience needed to leave level n (index 0 = level 1 → 2). */
export const XP_TO_NEXT: readonly number[] = [8, 16, 26, 38, 52];
export const LEVEL_UP_MAX_HP = 4;
/** Reaching one of these levels adds LEVEL_UP_ATTACK to the base attack. */
export const LEVEL_UP_ATTACK_AT: readonly number[] = [3, 5];
export const LEVEL_UP_ATTACK = 1;

/** Items on a supply room floor: how many, and how likely each kind is. */
export const SUPPLY_ITEMS_MIN = 2;
export const SUPPLY_ITEMS_MAX = 3;
export const LOOT_WEIGHTS = {
  medkit: 30,
  'oxygen-canister': 25,
  'energy-cell': 20,
  weapon: 8,
  armor: 7,
  chip: 6,
  rebreather: 4,
} as const;

/** Chance (percent) that a defeated enemy drops one consumable, and which one. */
export const DROP_CHANCE_PERCENT = 25;
export const DROP_WEIGHTS = {
  medkit: 40,
  'oxygen-canister': 30,
  'energy-cell': 30,
} as const;

/** A critical hit multiplies the damage by this much. */
export const CRIT_MULTIPLIER = 2;
