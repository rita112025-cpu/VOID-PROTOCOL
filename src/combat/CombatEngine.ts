import { appendLog, type GameState } from '../core/GameState';
import { RandomGenerator } from '../core/RandomGenerator';
import { CRIT_MULTIPLIER, MAX_LEVEL } from '../data/balance';
import { enemyDef } from '../data/enemies';
import { itemName } from '../data/items';
import { GUARD_CYCLE, type Enemy, type GuardStance } from '../entities/Enemy';
import { BASE_ATTACK_RANGE } from '../entities/Player';
import { effectiveStats } from '../systems/StatsSystem';
import { ARMOR_DEFS } from '../data/weapons';
import { defeatPlayer } from '../systems/DefeatSystem';
import { grantExperience } from '../systems/ExperienceSystem';
import { MAX_DAMAGE, MIN_DAMAGE, applyDamage, calculateDamage } from './DamageCalculator';
import { planEnemyAction } from './EnemyAI';
import { rollDrop, rollGuardianDrop } from '../world/LootSpawner';
import { reachProblem } from './targeting';

/** Reach of the player's unarmed attack (Manhattan distance); an equipped weapon replaces it. */
export const PLAYER_ATTACK_RANGE = BASE_ATTACK_RANGE;

/** A refused action changes nothing but the log (it never costs a resource or a turn). */
function refuse(state: GameState, message: string): GameState {
  return { ...state, log: appendLog(state, message) };
}

/** What every hit on a Guardian in its defensive stance deals, whatever it would have dealt. */
export const GUARDED_DAMAGE = MIN_DAMAGE;

/** Log note added to a hit that the defensive stance cut down. */
export const GUARDED_NOTE = '（防禦姿態）';

/** The damage `target` really takes from a player's hit of `damage`: GUARDED_DAMAGE while its stance is up. */
export function damageToEnemy(target: Enemy, damage: number): number {
  return target.guard?.active === true ? GUARDED_DAMAGE : damage;
}

/** What a defeated enemy leaves behind: the new state and the sentence about it for the log. */
export interface Defeat {
  state: GameState;
  /** Experience, drop and level-up news, written on the same log line as the kill. */
  note: string;
}

/**
 * Removes a defeated enemy and settles everything it brings, in one go: the
 * experience (and any level-ups, which may put a skill offer on the table) and
 * the drop, which lies where the enemy fell. What it drops depends only on
 * (seed, floor, enemy id); experience uses no randomness either.
 */
export function defeatEnemy(state: GameState, target: Enemy): Defeat {
  let next: GameState = { ...state, enemies: state.enemies.filter((enemy) => enemy.id !== target.id) };
  let note = '';

  const xp = enemyDef(target.kind).xpReward;
  const gain = grantExperience(next, xp);
  next = gain.state;
  if (state.player.stats.level < MAX_LEVEL) note += `獲得 ${xp} 點經驗。`;

  const dropped = target.kind === 'guardian' ? rollGuardianDrop(state.seed, state.floor, target.id) : rollDrop(state.seed, state.floor, target.id);
  if (dropped !== null) {
    next = {
      ...next,
      groundItems: [...next.groundItems, { id: next.nextItemId, item: dropped, position: { ...target.position } }],
      nextItemId: next.nextItemId + 1,
    };
    note += `它掉落了 ${itemName(dropped)}。`;
  }
  if (gain.newLevel !== null) {
    note += `升到 Lv ${gain.newLevel}！`;
    if (next.player.skillOffer !== null) note += '請選擇技能。';
  }
  return { state: next, note };
}

/** A wounded enemy that survives a player's hit turns on the player: it chases and remembers where they stand. */
export function alertEnemy(state: GameState, target: Enemy, hp: number): GameState {
  const alerted = { ...target, hp, aiState: 'chase' as const, lastSeen: { ...state.player.position }, searchTurnsLeft: 0 };
  return { ...state, enemies: state.enemies.map((enemy) => (enemy.id === target.id ? alerted : enemy)) };
}

/**
 * The player's basic attack on the enemy `targetId`.
 *
 * Refused (log line only) when no attack is left this turn, the target does not
 * exist (including one that was already defeated), it is out of reach or out of
 * sight (ranged weapons), or the weapon needs more energy than the player has.
 * Otherwise the target takes `calculateDamage(attack, target defense)` and the
 * attack is spent. A player with a critical chance draws one number from the run's
 * random generator per attack (and none without one) and deals double damage on a
 * crit. The target then dies (see `defeatEnemy`) or is alerted: it starts chasing
 * and remembers where the player stands, whether or not it can see them.
 * Never mutates `state`.
 */
export function playerAttack(state: GameState, targetId: number): GameState {
  const { player } = state;
  if (player.attacksLeft <= 0) return refuse(state, '本回合攻擊次數已用完，請結束回合。');

  const target = state.enemies.find((enemy) => enemy.id === targetId);
  if (!target) return refuse(state, '目標不存在。');
  const problem = reachProblem(state, target);
  if (problem === 'range') return refuse(state, '目標超出射程。');
  if (problem === 'sight') return refuse(state, '目標不在視線內。');

  const effective = effectiveStats(player);
  const energyCost = effective.energyCostPerAttack;
  if (player.stats.energy < energyCost) return refuse(state, '能源不足，無法攻擊。');

  const name = enemyDef(target.kind).name;
  let damage = calculateDamage(effective.attack, target.defense);
  let rngState = state.rngState;
  let crit = false;
  if (effective.critChance > 0) {
    const rng = RandomGenerator.fromState(state.rngState);
    crit = rng.int(1, 100) <= effective.critChance;
    rngState = rng.getState();
    if (crit) damage = Math.min(MAX_DAMAGE, damage * CRIT_MULTIPLIER);
  }
  // The stance comes last: a crit is still drawn (the random stream is the same), but the hit deals GUARDED_DAMAGE.
  const guarded = target.guard?.active === true;
  damage = damageToEnemy(target, damage);
  const hp = applyDamage(target.hp, damage);
  const spent = {
    ...player,
    attacksLeft: player.attacksLeft - 1,
    ...(energyCost > 0 ? { stats: { ...player.stats, energy: player.stats.energy - energyCost } } : {}),
  };
  const hit = `你攻擊 ${name}，造成 ${damage} 點傷害${crit ? '（暴擊！）' : ''}${guarded ? GUARDED_NOTE : ''}`;
  const afterSpend: GameState = { ...state, player: spent, rngState };

  if (hp === 0) {
    const { state: next, note } = defeatEnemy(afterSpend, target);
    return { ...next, log: appendLog(next, `${hit}，擊敗了它！${note}`) };
  }
  const next = alertEnemy(afterSpend, target, hp);
  return { ...next, log: appendLog(next, `${hit}（剩餘 HP ${hp}/${target.maxHp}）。`) };
}

/**
 * The Guardian's stance after this enemy phase. A stance that was up ends now
 * (it lasted until this, its next action). Only waking actions count: on every
 * GUARD_CYCLE-th one the Guardian takes its stance instead of acting.
 */
function nextGuard(guard: GuardStance, awake: boolean): { guard: GuardStance; stance: boolean } {
  if (!awake) return { guard: { actions: guard.actions, active: false }, stance: false };
  if (guard.actions >= GUARD_CYCLE - 1) return { guard: { actions: 0, active: true }, stance: true };
  return { guard: { actions: guard.actions + 1, active: false }, stance: false };
}

/** Carries out one enemy's plan against the current state (move, cool down, hit the player). */
function applyEnemyAction(state: GameState, enemy: Enemy): GameState {
  const plan = planEnemyAction(state, enemy);
  const name = enemyDef(enemy.kind).name;
  const guarding = enemy.guard === undefined ? null : nextGuard(enemy.guard, plan.aiState !== 'idle');
  // In its stance the Guardian neither moves nor attacks; it still notices and remembers the player.
  const stance = guarding?.stance === true;
  const attack = plan.attack && !stance;
  const acted: Enemy = {
    ...enemy,
    position: !stance && plan.steps.length > 0 ? { ...(plan.steps[plan.steps.length - 1] as Enemy['position']) } : enemy.position,
    aiState: plan.aiState,
    lastSeen: plan.lastSeen,
    searchTurnsLeft: plan.searchTurnsLeft,
    cooldownLeft: attack ? enemy.cooldown : Math.max(0, enemy.cooldownLeft - 1),
    ...(guarding === null ? {} : { guard: guarding.guard }),
  };
  let next: GameState = { ...state, enemies: state.enemies.map((other) => (other.id === enemy.id ? acted : other)) };
  if (plan.noticed) next = { ...next, log: appendLog(next, `${name} 發現了你！`) };
  if (stance) next = { ...next, log: appendLog(next, `${name} 進入防禦姿態。`) };
  if (!attack) return next;

  const { player } = next;
  const hit = calculateDamage(enemy.attack, effectiveStats(player).defense);
  // An Energy Shield spends energy to soften a hit, but only when that actually softens it (not a hit already at the minimum).
  const shield = player.equipment.armor === null ? null : ARMOR_DEFS[player.equipment.armor];
  const shielded =
    shield !== null && shield.shieldEnergyCost > 0 && player.stats.energy >= shield.shieldEnergyCost && hit > MIN_DAMAGE;
  const damage = shielded ? Math.max(MIN_DAMAGE, hit - shield.shieldReduction) : hit;
  const energy = shielded ? player.stats.energy - shield.shieldEnergyCost : player.stats.energy;
  const hp = applyDamage(player.stats.hp, damage);
  next = { ...next, player: { ...player, stats: { ...player.stats, hp, energy } } };
  const absorbed = shielded ? `，護盾吸收了 ${hit - damage} 點` : '';
  next = { ...next, log: appendLog(next, `${name} 攻擊你，造成 ${damage} 點傷害${absorbed}（HP ${hp}/${player.stats.maxHp}）。`) };
  return hp > 0 ? next : defeatPlayer(next, 'enemy');
}

/**
 * The enemy phase: every enemy acts once, in ascending id order, each on the
 * state the previous one left behind. It stops as soon as the player is down.
 * With no enemies it returns `state` itself, so a game without enemies plays
 * exactly as before. Uses no randomness and never mutates `state`.
 */
export function runEnemyPhase(state: GameState): GameState {
  if (state.enemies.length === 0) return state;
  let current = state;
  for (const { id } of state.enemies) {
    if (current.status !== 'playing') break;
    const enemy = current.enemies.find((candidate) => candidate.id === id);
    if (enemy) current = applyEnemyAction(current, enemy);
  }
  return current;
}
