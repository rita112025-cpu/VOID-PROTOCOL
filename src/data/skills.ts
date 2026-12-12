/**
 * Skill table (docs/PHASE3_PLAN.md, section 7). Every skill has three levels;
 * a higher level must never be weaker than the one below it (a test over this
 * table enforces it). Ids are stable strings that saves refer to.
 */

export type SkillId = 'power-strike' | 'pulse-wave' | 'emergency-repair' | 'tough-hide' | 'lung-capacity';

export const SKILL_IDS: readonly SkillId[] = ['power-strike', 'pulse-wave', 'emergency-repair', 'tough-hide', 'lung-capacity'];

export const MAX_SKILL_LEVEL = 3;

export interface SkillLevelDef {
  /** Energy spent per use; 0 for passive skills. */
  energy: number;
  /**
   * Named effect values (all whole numbers). Passive values are cumulative: the
   * engine adds only the difference to the previous level when a skill levels up.
   */
  effects: Readonly<Record<string, number>>;
}

export interface SkillDef {
  name: string;
  kind: 'active' | 'passive';
  /** Index 0 is level 1. Always `MAX_SKILL_LEVEL` entries. */
  levels: readonly SkillLevelDef[];
}

export const SKILL_DEFS: Readonly<Record<SkillId, SkillDef>> = {
  'power-strike': {
    name: 'Power Strike',
    kind: 'active',
    levels: [
      { energy: 4, effects: { multiplier: 2 } },
      { energy: 5, effects: { multiplier: 3 } },
      // Step 6 balance (approved 2026-12-12): level 3 multiplier 4 -> 3; at 4, Railgun +
      // Power Strike killed the boss on turn 3 with no damage taken, skipping phase 3.
      // Adjustment package 3 (approved 2026-12-12): energy 5 -> 4, so level 3 is
      // strictly better than level 2 (same multiplier 3, cheaper to use).
      { energy: 4, effects: { multiplier: 3 } },
    ],
  },
  'pulse-wave': {
    name: 'Pulse Wave',
    kind: 'active',
    levels: [
      { energy: 5, effects: { range: 1, multiplier: 1 } },
      { energy: 5, effects: { range: 2, multiplier: 1 } },
      { energy: 6, effects: { range: 2, multiplier: 2 } },
    ],
  },
  'emergency-repair': {
    name: 'Emergency Repair',
    kind: 'active',
    levels: [
      { energy: 4, effects: { heal: 8 } },
      { energy: 4, effects: { heal: 12 } },
      { energy: 3, effects: { heal: 16 } },
    ],
  },
  'tough-hide': {
    name: 'Tough Hide',
    kind: 'passive',
    levels: [
      { energy: 0, effects: { defense: 1 } },
      { energy: 0, effects: { defense: 2 } },
      { energy: 0, effects: { defense: 3 } },
    ],
  },
  'lung-capacity': {
    name: 'Lung Capacity',
    kind: 'passive',
    levels: [
      { energy: 0, effects: { maxOxygen: 10 } },
      { energy: 0, effects: { maxOxygen: 20 } },
      { energy: 0, effects: { maxOxygen: 30 } },
    ],
  },
};

export function isSkillId(id: unknown): id is SkillId {
  return typeof id === 'string' && (SKILL_IDS as readonly string[]).includes(id);
}
