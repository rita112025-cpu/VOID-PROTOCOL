import { describe, expect, it } from 'vitest';
import { calculateDamage } from '../src/combat/DamageCalculator';
import { nearestTarget, enemyIsInRange } from '../src/combat/targeting';
import { applyAction } from '../src/core/GameEngine';
import type { GameState } from '../src/core/GameState';
import { hasGameplayChange } from '../src/core/stateChange';
import { ENEMY_DEFS, ENEMY_KINDS, type EnemyKind } from '../src/data/enemies';
import { ARMOR_DEFS, ARMOR_IDS, WEAPON_DEFS, WEAPON_IDS, type WeaponId } from '../src/data/weapons';
import { runEnemyPhase } from '../src/combat/CombatEngine';
import { BASE_PLAYER_STATS } from '../src/entities/Player';
import { arena, corridor, enemyById } from './helpers/arena';
import { expectSavable, onlyLogged, withPlayer } from './helpers/loadout';

const TOUGH = { hp: 900, maxHp: 900 } as const;

/** A corridor with the player at x = 1 and one tough enemy `distance` tiles away. */
function duel(weapon: WeaponId | null, distance: number, kind: EnemyKind = 'robot', energy = 20): GameState {
  const state = arena(corridor(12), { player: { x: 1, y: 1 }, enemies: [{ kind, position: { x: 1 + distance, y: 1 }, ...TOUGH }] });
  const attacks = weapon === null ? 1 : WEAPON_DEFS[weapon].attacksPerTurn;
  return withPlayer(state, { equipment: { weapon }, attacksLeft: attacks, stats: { energy } });
}

const attack = (state: GameState) => applyAction(state, { type: 'attack', targetId: 1 });

describe('damage with each weapon', () => {
  it.each(ENEMY_KINDS.flatMap((kind) => WEAPON_IDS.map((weapon) => [kind, weapon] as const)))('%s hit by %s', (kind, weapon) => {
    const state = duel(weapon, 1, kind);
    const next = attack(state);
    const expected = calculateDamage(state.player.stats.attack + WEAPON_DEFS[weapon].attackBonus, ENEMY_DEFS[kind].defense);
    expect(enemyById(state, 1).hp - enemyById(next, 1).hp).toBe(expected);
    expect(next.player.attacksLeft).toBe(state.player.attacksLeft - 1);
    expectSavable(next);
  });

  it('bare hands still do base attack minus defense', () => {
    const state = duel(null, 1);
    expect(enemyById(state, 1).hp - enemyById(attack(state), 1).hp).toBe(calculateDamage(BASE_PLAYER_STATS.attack, ENEMY_DEFS.robot.defense));
  });

  it('a chip\'s attack bonus adds to the weapon\'s', () => {
    const state = withPlayer(duel('plasma-pistol', 1), { equipment: { chip: 'damage-boost' } });
    const hit = enemyById(state, 1).hp - enemyById(attack(state), 1).hp;
    expect(hit).toBe(calculateDamage(state.player.stats.attack + WEAPON_DEFS['plasma-pistol'].attackBonus + 2, ENEMY_DEFS.robot.defense));
    expect(hit).toBeGreaterThan(enemyById(state, 1).hp - enemyById(attack(duel('plasma-pistol', 1)), 1).hp);
  });
});

describe('weapon range', () => {
  it.each(WEAPON_IDS)('%s reaches exactly its range, not one further', (weapon) => {
    const { range } = WEAPON_DEFS[weapon];
    const inReach = duel(weapon, range);
    expect(enemyIsInRange(inReach, enemyById(inReach, 1))).toBe(true);
    expect(enemyById(attack(inReach), 1).hp).toBeLessThan(enemyById(inReach, 1).hp);

    const tooFar = duel(weapon, range + 1);
    expect(enemyIsInRange(tooFar, enemyById(tooFar, 1))).toBe(false);
    const refused = attack(tooFar);
    expect(onlyLogged(tooFar, refused)).toBe(true);
  });

  it('bare hands reach only the adjacent tile', () => {
    expect(onlyLogged(duel(null, 2), attack(duel(null, 2)))).toBe(true);
    expect(enemyById(attack(duel(null, 1)), 1).hp).toBeLessThan(enemyById(duel(null, 1), 1).hp);
  });

  it('"attack nearest" follows the weapon: nothing at distance 3 bare-handed, a target with a Pistol', () => {
    expect(nearestTarget(duel(null, 3))).toBeNull();
    expect(nearestTarget(duel('plasma-pistol', 3))).toBe(1);
  });
});

describe('line of sight', () => {
  /** x: 0 wall, 1 player, 2 wall, 3.. floor; the enemy stands at x = 4 (distance 3). */
  const walled = (weapon: WeaponId): GameState => {
    const state = arena(['#########', '#.#.....#', '#########'], {
      player: { x: 1, y: 1 },
      enemies: [{ kind: 'robot', position: { x: 4, y: 1 }, ...TOUGH }],
    });
    return withPlayer(state, { equipment: { weapon }, attacksLeft: WEAPON_DEFS[weapon].attacksPerTurn });
  };

  it.each(['plasma-pistol', 'assault-rifle', 'railgun'] as const)('%s needs a clear view: a wall in between refuses the shot', (weapon) => {
    const state = walled(weapon);
    expect(enemyIsInRange(state, enemyById(state, 1))).toBe(false);
    const next = attack(state);
    expect(onlyLogged(state, next)).toBe(true);
    expect(nearestTarget(state)).toBeNull();
  });

  it('the Energy Blade needs no view (its reach is 1, so a wall can never be in between)', () => {
    expect(WEAPON_DEFS['energy-blade'].needsLineOfSight).toBe(false);
    const adjacent = duel('energy-blade', 1);
    expect(enemyIsInRange(adjacent, enemyById(adjacent, 1))).toBe(true);
  });
});

describe('Assault Rifle fires twice a turn', () => {
  it('the second shot works and the third is refused', () => {
    const state = duel('assault-rifle', 2);
    const first = attack(state);
    const second = attack(first);
    expect(first.player.attacksLeft).toBe(1);
    expect(second.player.attacksLeft).toBe(0);
    expect(enemyById(second, 1).hp).toBeLessThan(enemyById(first, 1).hp);
    const third = attack(second);
    expect(onlyLogged(second, third)).toBe(true);
  });
});

describe('Railgun energy', () => {
  const cost = WEAPON_DEFS.railgun.energyCost;

  it('spends its energy cost per shot and nothing else', () => {
    const state = duel('railgun', 3, 'robot', cost + 4);
    const next = attack(state);
    expect(next.player.stats.energy).toBe(4);
    expect(enemyById(next, 1).hp).toBeLessThan(enemyById(state, 1).hp);
    expectSavable(next);
  });

  it('can fire with exactly the cost in energy, leaving 0', () => {
    expect(attack(duel('railgun', 3, 'robot', cost)).player.stats.energy).toBe(0);
  });

  it('is refused one point short: HP, energy and attacks all stay', () => {
    const state = duel('railgun', 3, 'robot', cost - 1);
    const next = attack(state);
    expect(onlyLogged(state, next)).toBe(true);
    expect(hasGameplayChange(state, next)).toBe(false);
  });

  it('weapons without an energy cost never touch energy', () => {
    for (const weapon of WEAPON_IDS.filter((id) => WEAPON_DEFS[id].energyCost === 0)) {
      const state = duel(weapon, 1, 'robot', 7);
      expect(attack(state).player.stats.energy, weapon).toBe(7);
    }
  });
});

describe('order of refusals', () => {
  it('no attacks left comes first, then reach, then view, then energy', () => {
    const spent = withPlayer(duel('railgun', 9), { attacksLeft: 0, stats: { energy: 0 } });
    expect(attack(spent).log.at(-1)!.message).toContain('攻擊次數');
    const far = withPlayer(duel('railgun', 9), { stats: { energy: 0 } });
    expect(attack(far).log.at(-1)!.message).toContain('射程');
    const broke = duel('railgun', 3, 'robot', 0);
    expect(attack(broke).log.at(-1)!.message).toContain('能源');
  });
});

describe('armor against enemy attacks', () => {
  const struck = (armor: (typeof ARMOR_IDS)[number] | null): number => {
    const state = withPlayer(
      arena(corridor(5), { player: { x: 2, y: 1 }, enemies: [{ kind: 'robot', position: { x: 1, y: 1 } }] }),
      // No energy: since step 3 an Energy Shield with energy softens hits (tested in EnergyShield.test.ts);
      // this block checks only the armor's defense bonus.
      { equipment: { armor }, stats: { energy: 0 } },
    );
    return state.player.stats.hp - runEnemyPhase(state).player.stats.hp;
  };

  it.each(ARMOR_IDS)('%s changes the damage a Robot deals by its defense bonus', (armor) => {
    const base = struck(null);
    const expected = calculateDamage(ENEMY_DEFS.robot.attack, 1 + ARMOR_DEFS[armor].defenseBonus);
    expect(struck(armor)).toBe(expected);
    expect(struck(armor)).toBeLessThanOrEqual(base);
  });

  it('with no armor the damage is what Phase 2 dealt', () => {
    expect(struck(null)).toBe(calculateDamage(ENEMY_DEFS.robot.attack, 1));
  });
});
