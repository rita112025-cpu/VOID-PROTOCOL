import { describe, expect, it } from 'vitest';
import { MAX_DAMAGE, MIN_DAMAGE, applyDamage, calculateDamage } from '../src/combat/DamageCalculator';
import { ENEMY_DEFS } from '../src/data/enemies';
import { BASE_PLAYER_STATS } from '../src/entities/Player';

describe('calculateDamage', () => {
  it('uses attack minus defense', () => {
    expect(calculateDamage(10, 3)).toBe(7);
    expect(calculateDamage(5, 0)).toBe(5);
  });

  it('never goes below the minimum, even when defense equals or exceeds attack', () => {
    expect(MIN_DAMAGE).toBe(1);
    expect(calculateDamage(5, 5)).toBe(1);
    expect(calculateDamage(2, 10)).toBe(1);
    expect(calculateDamage(0, 0)).toBe(1);
    expect(calculateDamage(5, -3)).toBe(8);
  });

  it('caps a hit at the maximum', () => {
    expect(MAX_DAMAGE).toBe(999);
    expect(calculateDamage(1000, 1)).toBe(999);
    expect(calculateDamage(1000, 0)).toBe(999);
    expect(calculateDamage(5000, 0)).toBe(999);
    expect(calculateDamage(999, 0)).toBe(999);
    expect(calculateDamage(998, 0)).toBe(998);
  });

  it('always returns a whole number, flooring fractional inputs first', () => {
    expect(calculateDamage(5.5, 0.4)).toBe(5);
    expect(Number.isInteger(calculateDamage(5.5, 0.4))).toBe(true);
    expect(calculateDamage(5.5, 0.4)).toBe(calculateDamage(Math.floor(5.5), Math.floor(0.4)));
    expect(calculateDamage(7.9, 2.1)).toBe(5);
    expect(calculateDamage(2.9, 2.1)).toBe(1);
  });

  it('rejects numbers that are not finite', () => {
    for (const bad of [NaN, Infinity, -Infinity]) {
      expect(() => calculateDamage(bad, 1)).toThrow(RangeError);
      expect(() => calculateDamage(1, bad)).toThrow(RangeError);
    }
  });

  it('matches the real stat table: player vs enemies, and enemies vs player', () => {
    const { attack, defense } = BASE_PLAYER_STATS;
    expect(calculateDamage(attack, ENEMY_DEFS.hunter.defense)).toBe(4);
    expect(calculateDamage(attack, ENEMY_DEFS.robot.defense)).toBe(3);
    expect(calculateDamage(attack, ENEMY_DEFS.drone.defense)).toBe(5);
    expect(calculateDamage(ENEMY_DEFS.hunter.attack, defense)).toBe(5);
    expect(calculateDamage(ENEMY_DEFS.robot.attack, defense)).toBe(4);
    expect(calculateDamage(ENEMY_DEFS.drone.attack, defense)).toBe(3);
    expect(calculateDamage(ENEMY_DEFS.mutant.attack, defense)).toBe(3);
  });
});

describe('applyDamage', () => {
  it('subtracts the damage', () => {
    expect(applyDamage(10, 3)).toBe(7);
  });

  it('stops at 0 instead of going negative', () => {
    expect(applyDamage(3, 10)).toBe(0);
    expect(applyDamage(3, 3)).toBe(0);
    expect(applyDamage(0, 5)).toBe(0);
  });

  it('stays a whole number', () => {
    expect(applyDamage(10.9, 2.5)).toBe(8);
    expect(Number.isInteger(applyDamage(10.9, 2.5))).toBe(true);
  });

  it('rejects non-finite input and negative damage (which would heal)', () => {
    expect(() => applyDamage(NaN, 1)).toThrow(RangeError);
    expect(() => applyDamage(5, Infinity)).toThrow(RangeError);
    expect(() => applyDamage(5, -1)).toThrow(RangeError);
  });
});
