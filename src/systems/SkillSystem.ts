import { GUARDED_NOTE, HALVED_NOTE, alertEnemy, damageToEnemy, defeatEnemy, hitBoss } from '../combat/CombatEngine';
import { calculateDamage, applyDamage } from '../combat/DamageCalculator';
import { reachProblem } from '../combat/targeting';
import { appendLog, type GameState } from '../core/GameState';
import { manhattan } from '../core/geometry';
import { enemyDef } from '../data/enemies';
import { SKILL_DEFS, type SkillId } from '../data/skills';
import type { Enemy } from '../entities/Enemy';
import type { LearnedSkill, PlayerState } from '../entities/Player';
import { hasLineOfSight } from '../world/LineOfSight';
import { withNextOffer } from './SkillOffer';
import { effectiveStats } from './StatsSystem';

/** A refused action changes nothing but the log (it never costs a resource, a turn or a random number). */
function refuse(state: GameState, message: string): GameState {
  return { ...state, log: appendLog(state, message) };
}

/**
 * Picks one of the offered skills: learns it at level 1, or raises a learned one
 * by a level. A passive skill writes only the *increase* into the base stats right
 * away (Tough Hide: defense; Lung Capacity: max oxygen, and the oxygen on hand
 * grows by the same amount), so a saved game just holds the result. If more picks
 * are waiting the next offer comes up at once.
 */
export function chooseSkill(state: GameState, skill: SkillId): GameState {
  const { player } = state;
  if (player.skillOffer === null) return refuse(state, '目前沒有技能可以選擇。');
  if (!player.skillOffer.includes(skill)) return refuse(state, '這個技能不在選項內。');

  const def = SKILL_DEFS[skill];
  const before = player.skills.find((learned) => learned.id === skill)?.level ?? 0;
  const level = before + 1;
  const skills: LearnedSkill[] =
    before === 0
      ? [...player.skills, { id: skill, level }]
      : player.skills.map((learned) => (learned.id === skill ? { ...learned, level } : learned));

  let stats = player.stats;
  const gained = (key: string): number => (def.levels[level - 1]?.effects[key] ?? 0) - (before > 0 ? (def.levels[before - 1]?.effects[key] ?? 0) : 0);
  if (skill === 'tough-hide') stats = { ...stats, defense: stats.defense + gained('defense') };
  if (skill === 'lung-capacity') {
    const more = gained('maxOxygen');
    stats = { ...stats, maxOxygen: stats.maxOxygen + more, oxygen: stats.oxygen + more };
  }
  const chosen: GameState = {
    ...state,
    player: { ...player, stats, skills, skillPicks: player.skillPicks - 1, skillOffer: null },
  };
  const next = withNextOffer(chosen);
  const message = before === 0 ? `學會了 ${def.name}。` : `${def.name} 升到 Lv ${level}。`;
  return { ...next, log: appendLog(next, message) };
}

function spend(player: PlayerState, energy: number, attacks: number, items: number): PlayerState {
  return {
    ...player,
    attacksLeft: player.attacksLeft - attacks,
    itemUsesLeft: player.itemUsesLeft - items,
    stats: { ...player.stats, energy: player.stats.energy - energy },
  };
}

/**
 * One skill hit on `target`: damage, then either a defeat (with its note) or
 * an alerted survivor. `notes` are the boss's own log lines (a phase entry, the
 * defeat line), appended by the caller after the skill's log line.
 */
function strike(state: GameState, target: Enemy, attack: number, multiplier: number): { state: GameState; text: string; notes: string[] } {
  const name = enemyDef(target.kind).name;
  // A Guardian in its stance takes GUARDED_DAMAGE from each hit; every other target is hit as before.
  const guard = target.guard?.active === true ? GUARDED_NOTE : '';
  const damage = damageToEnemy(target, calculateDamage(attack * multiplier, target.defense));
  // The boss has its own damage order (docs/PHASE4_PLAN.md 4.3), never defeatEnemy.
  if (target.kind === 'overseer') {
    const bossHit = hitBoss(state, target, damage);
    const text = `${name} 受到 ${bossHit.damage} 點傷害${guard}${bossHit.halved ? HALVED_NOTE : ''}${
      bossHit.defeated ? '，被擊敗了！' : `（剩餘 HP ${bossHit.hp}/${target.maxHp}）。`
    }`;
    return { state: bossHit.state, text, notes: bossHit.notes };
  }
  const hp = applyDamage(target.hp, damage);
  if (hp === 0) {
    const { state: next, note } = defeatEnemy(state, target);
    return { state: next, text: `${name} 受到 ${damage} 點傷害${guard}，被擊敗了！${note}`, notes: [] };
  }
  return { state: alertEnemy(state, target, hp), text: `${name} 受到 ${damage} 點傷害${guard}（剩餘 HP ${hp}/${target.maxHp}）。`, notes: [] };
}

/**
 * Uses a learned active skill. Refused (log line only, nothing spent, no random
 * number drawn) when the skill is not learned or is passive, the action it needs
 * (an attack, or the turn's item action for Emergency Repair) is used up, the
 * energy is short, or there is nothing valid to hit (in that order). Skills do
 * not crit and pay only their own energy (not a weapon's).
 */
export function useSkill(state: GameState, skill: SkillId, targetId?: number): GameState {
  const { player } = state;
  const learned = player.skills.find((entry) => entry.id === skill);
  if (!learned) return refuse(state, '尚未學會這個技能。');
  const def = SKILL_DEFS[skill];
  if (def.kind === 'passive') return refuse(state, '被動技能不能主動使用。');
  const level = def.levels[learned.level - 1];
  if (!level) return refuse(state, '尚未學會這個技能。');
  const { energy } = level;
  const effects = level.effects;

  if (skill === 'emergency-repair') {
    if (player.itemUsesLeft <= 0) return refuse(state, '本回合已經使用過物品，請結束回合。');
    if (player.stats.energy < energy) return refuse(state, '能源不足，無法使用技能。');
    if (player.stats.hp >= player.stats.maxHp) return refuse(state, 'HP 已滿，不需要使用。');
    const hp = Math.min(player.stats.maxHp, player.stats.hp + (effects.heal ?? 0));
    const used = spend(player, energy, 0, 1);
    const next: GameState = { ...state, player: { ...used, stats: { ...used.stats, hp } } };
    return { ...next, log: appendLog(next, `使用 ${def.name}，HP +${hp - player.stats.hp}（HP ${hp}/${player.stats.maxHp}）。`) };
  }

  if (player.attacksLeft <= 0) return refuse(state, '本回合攻擊次數已用完，請結束回合。');
  if (player.stats.energy < energy) return refuse(state, '能源不足，無法使用技能。');
  const attack = effectiveStats(player).attack;
  const multiplier = effects.multiplier ?? 1;

  if (skill === 'power-strike') {
    const target = state.enemies.find((enemy) => enemy.id === targetId);
    if (!target) return refuse(state, '目標不存在。');
    const problem = reachProblem(state, target);
    if (problem === 'range') return refuse(state, '目標超出射程。');
    if (problem === 'sight') return refuse(state, '目標不在視線內。');
    const paid: GameState = { ...state, player: spend(player, energy, 1, 0) };
    const hit = strike(paid, target, attack, multiplier);
    let next: GameState = { ...hit.state, log: appendLog(hit.state, `你使用 ${def.name}：${hit.text}`) };
    for (const note of hit.notes) next = { ...next, log: appendLog(next, note) };
    return next;
  }

  // pulse-wave: every enemy within the skill's range; the next tile needs no view, further ones do.
  const range = effects.range ?? 1;
  const inWave = state.enemies.filter((enemy) => {
    const distance = manhattan(player.position, enemy.position);
    return distance <= range && (distance <= 1 || hasLineOfSight(state.map, player.position, enemy.position));
  });
  if (inWave.length === 0) return refuse(state, '範圍內沒有敵人。');
  let current: GameState = { ...state, player: spend(player, energy, 1, 0) };
  const parts: string[] = [];
  const notes: string[] = [];
  for (const enemy of inWave) {
    // A boss killed earlier in the wave takes its summons with it (docs/PHASE4_PLAN.md 4.3), so one of the
    // wave's targets may already be gone; it is simply skipped, never hit again.
    const live = current.enemies.find((candidate) => candidate.id === enemy.id);
    if (live === undefined) continue;
    const hit = strike(current, live, attack, multiplier);
    current = hit.state;
    parts.push(hit.text);
    notes.push(...hit.notes);
  }
  let next: GameState = { ...current, log: appendLog(current, `你使用 ${def.name}：${parts.join(' ')}`) };
  for (const note of notes) next = { ...next, log: appendLog(next, note) };
  return next;
}
