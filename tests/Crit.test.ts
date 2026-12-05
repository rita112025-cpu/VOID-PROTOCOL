import { describe, expect, it } from 'vitest';
import { MAX_DAMAGE, calculateDamage } from '../src/combat/DamageCalculator';
import { runEnemyPhase } from '../src/combat/CombatEngine';
import { RandomGenerator } from '../src/core/RandomGenerator';
import type { GameState } from '../src/core/GameState';
import { CRIT_MULTIPLIER } from '../src/data/balance';
import { ENEMY_DEFS } from '../src/data/enemies';
import { CHIP_DEFS } from '../src/data/weapons';
import { BASE_PLAYER_STATS } from '../src/entities/Player';
import { enemyById } from './helpers/arena';
import { attackEnemy, toughDuel } from './helpers/fighting';
import { expectSavable, onlyLogged, withPlayer } from './helpers/loadout';

const CHANCE = CHIP_DEFS['critical-chance'].critChance;
const rolls = (rngState: number): number => RandomGenerator.fromState(rngState).int(1, 100);

/** A run RNG state whose next roll is (or is not) a crit, found by search so the tests do not hard-code numbers. */
function stateWhere(crit: boolean): number {
  for (let seed = 1; seed < 10_000; seed++) {
    const state = new RandomGenerator(seed).getState();
    if ((rolls(state) <= CHANCE) === crit) return state;
  }
  throw new Error('no state found');
}

const armed = (rngState: number, extra: Parameters<typeof toughDuel>[1] = {}): GameState => ({
  ...toughDuel('robot', { equipment: { chip: 'critical-chance' }, ...extra }),
  rngState,
});
const dealt = (before: GameState, after: GameState) => enemyById(before, 1).hp - enemyById(after, 1).hp;

describe('critical hits', () => {
  const normal = calculateDamage(BASE_PLAYER_STATS.attack, ENEMY_DEFS.robot.defense);

  it('a roll within the chance doubles the damage, writes the advanced generator state back and says so', () => {
    const rng = stateWhere(true);
    const state = armed(rng);
    const next = attackEnemy(state);
    expect(dealt(state, next)).toBe(Math.min(MAX_DAMAGE, normal * CRIT_MULTIPLIER));
    const expected = RandomGenerator.fromState(rng);
    expected.int(1, 100);
    expect(next.rngState).toBe(expected.getState());
    expect(next.rngState).not.toBe(rng);
    expect(next.log.at(-1)!.message).toContain('暴擊');
    expectSavable(next);
  });

  it('a roll above the chance is a normal hit, but the generator still moves on', () => {
    const rng = stateWhere(false);
    const state = armed(rng);
    const next = attackEnemy(state);
    expect(dealt(state, next)).toBe(normal);
    expect(next.rngState).not.toBe(rng);
    expect(next.log.at(-1)!.message).not.toContain('暴擊');
  });

  it('the next attack continues the same random sequence (a saved game sees the same crits)', () => {
    const rng = stateWhere(true);
    const first = attackEnemy({ ...armed(rng), player: { ...armed(rng).player, attacksLeft: 5 } });
    const expectedSecondRoll = rolls(first.rngState);
    const second = attackEnemy(first);
    expect(dealt(first, second) > normal - 1).toBe(true);
    expect(dealt(first, second) === normal * CRIT_MULTIPLIER).toBe(expectedSecondRoll <= CHANCE);
  });

  it('never goes above the damage cap', () => {
    const rng = stateWhere(true);
    const state = armed(rng, { stats: { attack: 900 } });
    const next = attackEnemy({ ...state, enemies: state.enemies.map((e) => ({ ...e, hp: 5000, maxHp: 5000 })) });
    expect(5000 - enemyById(next, 1).hp).toBe(MAX_DAMAGE);
    expectSavable(next);
  });

  it('the damage stays a whole number with a fractional attack', () => {
    const state = armed(stateWhere(true), { stats: { attack: 7.6 } });
    const next = attackEnemy(state);
    expect(Number.isInteger(dealt(state, next))).toBe(true);
    expect(Number.isInteger(enemyById(next, 1).hp)).toBe(true);
    expectSavable(next);
  });
});

describe('no random number is drawn unless there is a chance to crit', () => {
  it('without a crit chance, attacking leaves rngState alone', () => {
    const state = toughDuel('robot');
    expect(attackEnemy(state).rngState).toBe(state.rngState);
  });

  it('other chips and weapons have no crit chance either', () => {
    for (const chip of ['damage-boost', 'oxygen-efficiency', 'energy-recovery'] as const) {
      const state = toughDuel('robot', { equipment: { chip, weapon: 'plasma-pistol' } });
      expect(attackEnemy(state).rngState, chip).toBe(state.rngState);
    }
  });

  it('a refused attack draws nothing, even with the crit chip', () => {
    const rng = stateWhere(true);
    const far = armed(rng, { attacksLeft: 0 });
    expect(onlyLogged(far, attackEnemy(far))).toBe(true);
    expect(attackEnemy(far).rngState).toBe(rng);
    const missing = armed(rng);
    expect(attackEnemy(missing, 99).rngState).toBe(rng);
  });

  it('a kill with the chip draws exactly once, like any attack', () => {
    const rng = stateWhere(false);
    const state = { ...armed(rng), enemies: toughDuel('robot').enemies.map((e) => ({ ...e, hp: 1, maxHp: 1 })) };
    const expected = RandomGenerator.fromState(rng);
    expected.int(1, 100);
    expect(attackEnemy(state).rngState).toBe(expected.getState());
  });

  it('the enemy phase never touches rngState, crit chip or not', () => {
    const state = armed(stateWhere(true));
    expect(runEnemyPhase(state).rngState).toBe(state.rngState);
  });

  it('a Critical Chance chip is the only source of crit chance in the data', () => {
    const withChance = Object.entries(CHIP_DEFS).filter(([, def]) => def.critChance > 0).map(([id]) => id);
    expect(withChance).toEqual(['critical-chance']);
    expect(withPlayer(toughDuel('robot'), {}).player.equipment.chip).toBeNull();
  });
});
