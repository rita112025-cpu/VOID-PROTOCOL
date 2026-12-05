import { describe, expect, it } from 'vitest';
import { calculateDamage, MIN_DAMAGE } from '../src/combat/DamageCalculator';
import { runEnemyPhase } from '../src/combat/CombatEngine';
import type { GameState } from '../src/core/GameState';
import { ENEMY_DEFS } from '../src/data/enemies';
import { ARMOR_DEFS, ARMOR_IDS, type ArmorId } from '../src/data/weapons';
import { arena, corridor } from './helpers/arena';
import { expectSavable, withPlayer } from './helpers/loadout';

const shield = ARMOR_DEFS['energy-shield'];
const robot = ENEMY_DEFS.robot;

/** A Robot next to the player; the player's base defense is the default. */
function fight(armor: ArmorId | null, energy: number, defense?: number): GameState {
  const state = arena(corridor(5), { player: { x: 2, y: 1 }, enemies: [{ kind: 'robot', position: { x: 1, y: 1 } }] });
  return withPlayer(state, { equipment: { armor }, stats: { energy, ...(defense === undefined ? {} : { defense }) } });
}

const baseDefense = fight(null, 0).player.stats.defense;
const plainHit = calculateDamage(robot.attack, baseDefense + shield.defenseBonus);

describe('Energy Shield', () => {
  it('softens a hit by its reduction (at least 1) and spends its energy', () => {
    expect(plainHit).toBeGreaterThan(MIN_DAMAGE); // the cases below need a hit the shield can soften
    const state = fight('energy-shield', 20);
    const next = runEnemyPhase(state);
    expect(state.player.stats.hp - next.player.stats.hp).toBe(Math.max(MIN_DAMAGE, plainHit - shield.shieldReduction));
    expect(next.player.stats.energy).toBe(20 - shield.shieldEnergyCost);
    expect(next.log.at(-1)!.message).toContain('護盾');
    expectSavable(next);
  });

  it('works with exactly the energy it costs, leaving 0', () => {
    const next = runEnemyPhase(fight('energy-shield', shield.shieldEnergyCost));
    expect(next.player.stats.energy).toBe(0);
    expect(fight('energy-shield', shield.shieldEnergyCost).player.stats.hp - next.player.stats.hp).toBeLessThan(plainHit);
  });

  it('does not trigger one point short of the energy: full damage, energy untouched', () => {
    const state = fight('energy-shield', shield.shieldEnergyCost - 1);
    const next = runEnemyPhase(state);
    expect(state.player.stats.hp - next.player.stats.hp).toBe(plainHit);
    expect(next.player.stats.energy).toBe(shield.shieldEnergyCost - 1);
    expect(next.log.at(-1)!.message).not.toContain('護盾');
  });

  it('does not trigger (and spends nothing) when the hit is already the minimum', () => {
    const state = fight('energy-shield', 20, 500);
    const next = runEnemyPhase(state);
    expect(state.player.stats.hp - next.player.stats.hp).toBe(MIN_DAMAGE);
    expect(next.player.stats.energy).toBe(20);
  });

  it('never takes a hit below 1 even when the reduction is larger than the hit', () => {
    // A hit of exactly MIN_DAMAGE + 1 reduced by 3 must stop at 1.
    const defense = robot.attack - (MIN_DAMAGE + 1);
    const state = fight('energy-shield', 20, defense);
    const next = runEnemyPhase(state);
    expect(state.player.stats.hp - next.player.stats.hp).toBe(MIN_DAMAGE);
    expect(next.player.stats.energy).toBe(20 - shield.shieldEnergyCost);
  });

  it('another armor never spends energy, whatever it is', () => {
    for (const armor of ARMOR_IDS.filter((id) => id !== 'energy-shield')) {
      const next = runEnemyPhase(fight(armor, 20));
      expect(next.player.stats.energy, armor).toBe(20);
    }
    expect(runEnemyPhase(fight(null, 20)).player.stats.energy).toBe(20);
  });

  it('uses energy once per hit: two hits in a row take two charges', () => {
    const state = fight('energy-shield', 20);
    const first = runEnemyPhase(state);
    // Robot cooldown: skip enemy turns until it can strike again.
    let again = first;
    for (let i = 0; i < 5 && again.player.stats.energy === first.player.stats.energy; i++) again = runEnemyPhase(again);
    expect(again.player.stats.energy).toBe(first.player.stats.energy - shield.shieldEnergyCost);
  });

  it('the shield can still be beaten: the blow that empties HP is a lost run through the enemy flow', () => {
    const state = withPlayer(fight('energy-shield', 20), { stats: { hp: 1 } });
    const next = runEnemyPhase(state);
    expect(next.status).toBe('lost');
    expect(next.lostReason).toBe('enemy');
    expect(next.log.at(-1)!.message).toBe('你被擊倒了……');
  });
});
