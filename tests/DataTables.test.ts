import { describe, expect, it } from 'vitest';
import * as balance from '../src/data/balance';
import {
  CONSUMABLE_DEFS,
  CONSUMABLE_IDS,
  EFFECT_KINDS,
  EQUIPMENT_IDS,
  ITEM_IDS,
  isConsumableId,
  isItemId,
} from '../src/data/items';
import { MAX_SKILL_LEVEL, SKILL_DEFS, SKILL_IDS, isSkillId } from '../src/data/skills';
import { ARMOR_DEFS, ARMOR_IDS, CHIP_DEFS, CHIP_IDS, WEAPON_DEFS, WEAPON_IDS } from '../src/data/weapons';

/**
 * These tests check properties that must hold whatever the balancing step does
 * to the numbers: ids, shapes, ranges, monotonic skills. The concrete starting
 * values live in docs/PHASE3_PLAN.md; the final ones get pinned after balancing.
 */

const isWhole = (n: number) => Number.isInteger(n);
const KEBAB = /^[a-z]+(-[a-z]+)*$/;

/**
 * Ids saves may already refer to. Written out on purpose and never to be
 * shortened: removing or renaming an id needs a new save version and migration.
 */
const PUBLISHED = {
  weapons: ['plasma-pistol', 'assault-rifle', 'energy-blade', 'railgun'],
  armor: ['light-armor', 'heavy-armor', 'energy-shield'],
  chips: ['damage-boost', 'oxygen-efficiency', 'critical-chance', 'energy-recovery'],
  consumables: ['medkit', 'oxygen-canister', 'energy-cell', 'rebreather'],
  skills: ['power-strike', 'pulse-wave', 'emergency-repair', 'tough-hide', 'lung-capacity'],
  effects: ['rebreather'],
} as const;

describe('published ids (only ever added to)', () => {
  it.each([
    ['weapons', WEAPON_IDS, PUBLISHED.weapons],
    ['armor', ARMOR_IDS, PUBLISHED.armor],
    ['chips', CHIP_IDS, PUBLISHED.chips],
    ['consumables', CONSUMABLE_IDS, PUBLISHED.consumables],
    ['skills', SKILL_IDS, PUBLISHED.skills],
    ['effects', EFFECT_KINDS, PUBLISHED.effects],
  ] as const)('keeps every published %s id', (_name, current, published) => {
    for (const id of published) expect(current as readonly string[], id).toContain(id);
  });
});

describe('item ids', () => {
  it('are unique across all item kinds, in stable kebab-case', () => {
    expect(new Set(ITEM_IDS).size).toBe(ITEM_IDS.length);
    for (const id of [...ITEM_IDS, ...SKILL_IDS]) expect(id, id).toMatch(KEBAB);
  });

  it('ITEM_IDS is exactly the consumables plus all equipment', () => {
    expect([...ITEM_IDS].sort()).toEqual([...CONSUMABLE_IDS, ...WEAPON_IDS, ...ARMOR_IDS, ...CHIP_IDS].sort());
    expect([...EQUIPMENT_IDS].sort()).toEqual([...WEAPON_IDS, ...ARMOR_IDS, ...CHIP_IDS].sort());
  });

  it('the guards accept every table id and reject anything else', () => {
    for (const id of ITEM_IDS) expect(isItemId(id)).toBe(true);
    for (const id of CONSUMABLE_IDS) expect(isConsumableId(id)).toBe(true);
    for (const id of EQUIPMENT_IDS) expect(isConsumableId(id)).toBe(false);
    for (const id of SKILL_IDS) expect(isSkillId(id)).toBe(true);
    for (const bad of ['', 'nope', 'Medkit', null, undefined, 5, {}, []]) {
      expect(isItemId(bad)).toBe(false);
      expect(isSkillId(bad)).toBe(false);
    }
  });
});

describe('equipment tables', () => {
  it('have one definition per id and nothing extra', () => {
    expect(Object.keys(WEAPON_DEFS).sort()).toEqual([...WEAPON_IDS].sort());
    expect(Object.keys(ARMOR_DEFS).sort()).toEqual([...ARMOR_IDS].sort());
    expect(Object.keys(CHIP_DEFS).sort()).toEqual([...CHIP_IDS].sort());
  });

  it('weapons: whole non-negative numbers, range and attacks per turn at least 1', () => {
    for (const id of WEAPON_IDS) {
      const def = WEAPON_DEFS[id];
      expect(def.name, id).not.toBe('');
      for (const n of [def.attackBonus, def.energyCost]) expect(isWhole(n) && n >= 0, id).toBe(true);
      for (const n of [def.range, def.attacksPerTurn]) expect(isWhole(n) && n >= 1, id).toBe(true);
      // A ranged weapon needs a clear shot; a melee one never does.
      expect(def.needsLineOfSight, id).toBe(def.range > 1);
    }
  });

  it('armor: whole non-negative numbers; a shield has both a cost and a reduction, or neither', () => {
    for (const id of ARMOR_IDS) {
      const def = ARMOR_DEFS[id];
      expect(def.name, id).not.toBe('');
      for (const n of [def.defenseBonus, def.movementPenalty, def.shieldEnergyCost, def.shieldReduction]) {
        expect(isWhole(n) && n >= 0, id).toBe(true);
      }
      expect(def.shieldEnergyCost > 0, id).toBe(def.shieldReduction > 0);
    }
  });

  it('chips: whole numbers in range; the crit chance is a percentage; oxygen drains at least every 2nd turn or each turn', () => {
    for (const id of CHIP_IDS) {
      const def = CHIP_DEFS[id];
      expect(def.name, id).not.toBe('');
      for (const n of [def.attackBonus, def.energyRegen]) expect(isWhole(n) && n >= 0, id).toBe(true);
      expect(isWhole(def.critChance) && def.critChance >= 0 && def.critChance <= 100, id).toBe(true);
      expect(isWhole(def.oxygenDrainEvery) && def.oxygenDrainEvery >= 1, id).toBe(true);
    }
  });
});

describe('consumable table', () => {
  it('has one definition per consumable, each with a positive whole amount or duration', () => {
    expect(Object.keys(CONSUMABLE_DEFS).sort()).toEqual([...CONSUMABLE_IDS].sort());
    for (const id of CONSUMABLE_IDS) {
      const def = CONSUMABLE_DEFS[id];
      expect(def.name, id).not.toBe('');
      if (def.effect === 'start-effect') {
        expect(EFFECT_KINDS, id).toContain(def.kind);
        expect(isWhole(def.turns) && def.turns >= 1, id).toBe(true);
      } else {
        expect(isWhole(def.amount) && def.amount >= 1, id).toBe(true);
      }
    }
  });
});

describe('skill table', () => {
  it('has one definition per id, with exactly MAX_SKILL_LEVEL levels of whole numbers', () => {
    expect(Object.keys(SKILL_DEFS).sort()).toEqual([...SKILL_IDS].sort());
    for (const id of SKILL_IDS) {
      const def = SKILL_DEFS[id];
      expect(def.name, id).not.toBe('');
      expect(def.levels, id).toHaveLength(MAX_SKILL_LEVEL);
      for (const level of def.levels) {
        expect(isWhole(level.energy) && level.energy >= 0, id).toBe(true);
        expect(Object.keys(level.effects).length, id).toBeGreaterThan(0);
        for (const value of Object.values(level.effects)) expect(isWhole(value) && value >= 1, id).toBe(true);
      }
    }
  });

  it('active skills cost energy, passive skills cost none', () => {
    for (const id of SKILL_IDS) {
      const def = SKILL_DEFS[id];
      for (const level of def.levels) expect(level.energy > 0, id).toBe(def.kind === 'active');
    }
  });

  it('a higher level is never weaker and is strictly better in at least one effect; energy rises by at most 1', () => {
    for (const id of SKILL_IDS) {
      const { levels } = SKILL_DEFS[id];
      for (let i = 1; i < levels.length; i++) {
        const low = levels[i - 1]!;
        const high = levels[i]!;
        const keys = Object.keys(low.effects);
        expect(Object.keys(high.effects).sort(), `${id} level ${i + 1}`).toEqual([...keys].sort());
        for (const key of keys) {
          expect(high.effects[key]!, `${id} ${key} level ${i + 1}`).toBeGreaterThanOrEqual(low.effects[key]!);
        }
        // Step 6 balance (approved 2026-12-12): Power Strike level 3 multiplier 4 -> 3;
        // adjustment package 3 then set its energy 5 -> 4, so level 3 is strictly
        // better than level 2 by cost, not by effect. Assert that distinction here.
        if (id === 'power-strike' && i === 2) {
          expect(high.effects).toEqual(low.effects);
          expect(high.energy).toBe(low.energy - 1);
        } else {
          expect(keys.some((key) => high.effects[key]! > low.effects[key]!), `${id} level ${i + 1} is no better`).toBe(true);
        }
        expect(high.energy - low.energy, `${id} level ${i + 1} energy`).toBeLessThanOrEqual(1);
      }
    }
  });
});

describe('balance constants', () => {
  it('have the right shape (the values themselves are tuned later)', () => {
    expect(isWhole(balance.INVENTORY_CAPACITY) && balance.INVENTORY_CAPACITY >= 1).toBe(true);
    expect(isWhole(balance.STACK_LIMIT) && balance.STACK_LIMIT >= 1).toBe(true);
    expect(isWhole(balance.OXYGEN_DRAIN_PER_TURN) && balance.OXYGEN_DRAIN_PER_TURN >= 1).toBe(true);
    expect(isWhole(balance.SUFFOCATION_DAMAGE) && balance.SUFFOCATION_DAMAGE >= 1).toBe(true);
    expect(balance.XP_TO_NEXT).toHaveLength(balance.MAX_LEVEL - 1);
    for (const need of balance.XP_TO_NEXT) expect(isWhole(need) && need >= 1).toBe(true);
    expect(balance.SUPPLY_ITEMS_MIN).toBeLessThanOrEqual(balance.SUPPLY_ITEMS_MAX);
    expect(balance.DROP_CHANCE_PERCENT).toBeGreaterThanOrEqual(0);
    expect(balance.DROP_CHANCE_PERCENT).toBeLessThanOrEqual(100);
    for (const weight of [...Object.values(balance.LOOT_WEIGHTS), ...Object.values(balance.DROP_WEIGHTS)]) {
      expect(isWhole(weight) && weight >= 0).toBe(true);
    }
    expect(Object.values(balance.LOOT_WEIGHTS).some((w) => w > 0)).toBe(true);
    expect(Object.values(balance.DROP_WEIGHTS).some((w) => w > 0)).toBe(true);
    expect(isWhole(balance.CRIT_MULTIPLIER) && balance.CRIT_MULTIPLIER >= 1).toBe(true);
  });

  it('drops only ever name consumables', () => {
    for (const id of Object.keys(balance.DROP_WEIGHTS)) expect(isConsumableId(id)).toBe(true);
  });
});
