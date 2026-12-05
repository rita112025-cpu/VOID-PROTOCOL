import { describe, expect, it } from 'vitest';
import { createNewGame } from '../src/core/GameEngine';
import { ARMOR_DEFS, ARMOR_IDS, CHIP_DEFS, CHIP_IDS, WEAPON_DEFS, WEAPON_IDS } from '../src/data/weapons';
import { ATTACKS_PER_TURN, BASE_ATTACK_RANGE } from '../src/entities/Player';
import { effectiveStats } from '../src/systems/StatsSystem';
import { withPlayer } from './helpers/loadout';

const base = createNewGame('effective').player;

describe('effectiveStats with nothing equipped', () => {
  it('equals the base values field by field', () => {
    const e = effectiveStats(base);
    expect(e.attack).toBe(base.stats.attack);
    expect(e.defense).toBe(base.stats.defense);
    expect(e.movement).toBe(base.stats.movement);
    expect(e.range).toBe(BASE_ATTACK_RANGE);
    expect(e.needsLineOfSight).toBe(false);
    expect(e.attacksPerTurn).toBe(ATTACKS_PER_TURN);
    expect(e.energyCostPerAttack).toBe(0);
    expect(e.critChance).toBe(0);
    expect(e.energyRegen).toBe(0);
    expect(e.oxygenDrainEvery).toBe(1);
    expect(e.oxygenFree).toBe(false);
  });

  it('keeps fractional base attack and defense exactly (no rounding, no drift)', () => {
    const player = withPlayer(createNewGame('frac'), { stats: { attack: 5.5, defense: 1.25, movement: 3 } }).player;
    const e = effectiveStats(player);
    expect(e.attack).toBe(5.5);
    expect(e.defense).toBe(1.25);
    expect(e.movement).toBe(3);
  });
});

describe('effectiveStats with equipment', () => {
  it.each(WEAPON_IDS)('weapon %s sets range, shots, energy and adds its attack', (id) => {
    const def = WEAPON_DEFS[id];
    const e = effectiveStats(withPlayer(createNewGame('w'), { equipment: { weapon: id } }).player);
    expect(e.attack).toBe(base.stats.attack + def.attackBonus);
    expect(e.range).toBe(def.range);
    expect(e.needsLineOfSight).toBe(def.needsLineOfSight);
    expect(e.attacksPerTurn).toBe(def.attacksPerTurn);
    expect(e.energyCostPerAttack).toBe(def.energyCost);
    expect(e.defense).toBe(base.stats.defense);
    expect(e.movement).toBe(base.stats.movement);
  });

  it.each(ARMOR_IDS)('armor %s adds its defense and takes its movement penalty', (id) => {
    const def = ARMOR_DEFS[id];
    const e = effectiveStats(withPlayer(createNewGame('a'), { equipment: { armor: id } }).player);
    expect(e.defense).toBe(base.stats.defense + def.defenseBonus);
    expect(e.movement).toBe(def.movementPenalty > 0 ? Math.max(1, base.stats.movement - def.movementPenalty) : base.stats.movement);
    expect(e.attack).toBe(base.stats.attack);
  });

  it.each(CHIP_IDS)('chip %s applies its attack, crit, energy and oxygen values', (id) => {
    const def = CHIP_DEFS[id];
    const e = effectiveStats(withPlayer(createNewGame('c'), { equipment: { chip: id } }).player);
    expect(e.attack).toBe(base.stats.attack + def.attackBonus);
    expect(e.critChance).toBe(def.critChance);
    expect(e.energyRegen).toBe(def.energyRegen);
    expect(e.oxygenDrainEvery).toBe(def.oxygenDrainEvery);
    expect(e.defense).toBe(base.stats.defense);
  });

  it('a weapon and a chip both add to attack', () => {
    const player = withPlayer(createNewGame('both'), { equipment: { weapon: 'energy-blade', chip: 'damage-boost' } }).player;
    expect(effectiveStats(player).attack).toBe(base.stats.attack + WEAPON_DEFS['energy-blade'].attackBonus + CHIP_DEFS['damage-boost'].attackBonus);
  });

  it('heavy armor never takes movement below 1', () => {
    for (const movement of [1, 2, 3, 4]) {
      const player = withPlayer(createNewGame('move'), { stats: { movement }, equipment: { armor: 'heavy-armor' } }).player;
      expect(effectiveStats(player).movement, `base ${movement}`).toBe(Math.max(1, movement - ARMOR_DEFS['heavy-armor'].movementPenalty));
    }
  });

  it('armor without a penalty leaves even a movement of 0 untouched', () => {
    const player = withPlayer(createNewGame('zero'), { stats: { movement: 0 }, equipment: { armor: 'light-armor' } }).player;
    expect(effectiveStats(player).movement).toBe(0);
  });
});

describe('effectiveStats with effects', () => {
  it('a Rebreather effect makes oxygen free; nothing else changes', () => {
    const player = withPlayer(createNewGame('r'), { effects: [{ kind: 'rebreather', turnsLeft: 3 }] }).player;
    const e = effectiveStats(player);
    expect(e.oxygenFree).toBe(true);
    expect(e.attack).toBe(base.stats.attack);
    expect(e.movement).toBe(base.stats.movement);
  });
});

describe('effectiveStats is pure', () => {
  it('does not change the player it reads', () => {
    const player = withPlayer(createNewGame('pure'), { equipment: { weapon: 'railgun', armor: 'heavy-armor', chip: 'critical-chance' }, effects: [{ kind: 'rebreather', turnsLeft: 2 }] }).player;
    const snapshot = structuredClone(player);
    effectiveStats(player);
    expect(player).toEqual(snapshot);
  });
});
