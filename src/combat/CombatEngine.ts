import { appendLog, type BossPhase, type BossState, type GameState } from '../core/GameState';
import { manhattan, samePosition, type Position } from '../core/geometry';
import { RandomGenerator } from '../core/RandomGenerator';
import { CRIT_MULTIPLIER, MAX_LEVEL } from '../data/balance';
import { enemyDef } from '../data/enemies';
import { itemName } from '../data/items';
import { createEnemy, GUARD_CYCLE, type Enemy, type GuardStance } from '../entities/Enemy';
import { BASE_ATTACK_RANGE } from '../entities/Player';
import { BOSS_LIMITS } from '../systems/SaveSchema';
import { effectiveStats } from '../systems/StatsSystem';
import { ARMOR_DEFS } from '../data/weapons';
import { defeatPlayer } from '../systems/DefeatSystem';
import { grantExperience } from '../systems/ExperienceSystem';
import { MAX_DAMAGE, MIN_DAMAGE, applyDamage, calculateDamage } from './DamageCalculator';
import { planEnemyAction } from './EnemyAI';
import { getRoom, getTile, roomContains, type GameMap } from '../world/GameMap';
import { hasLineOfSight } from '../world/LineOfSight';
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

/**
 * The boss, CORE OVERSEER (docs/PHASE4_PLAN.md 4). Its numbers are the
 * starting values of the plan; the balance process retunes them (step 6).
 * Every boss hit — basic attack, Power Strike, Pulse Wave — goes through
 * `hitBoss`, so the order of 4.3 is the same everywhere.
 */

/** Damage of the phase 1 and 2 cross-lock shot (4.4). */
export const BOSS_SHOT_DAMAGE = 8;
/** Damage of the phase 3 melee hit on an adjacent player (4.4). */
export const BOSS_MELEE_DAMAGE = 10;
/** Damage of the overload blast: Manhattan distance 2 or less (4.4). */
export const BOSS_BLAST_INNER_DAMAGE = 15;
/** Damage of the overload blast: Manhattan distance 3 to 6, with line of sight (4.4). */
export const BOSS_BLAST_OUTER_DAMAGE = 6;
/** The blast's inner ring reaches this far, with no line of sight needed (4.4). */
export const BOSS_BLAST_INNER_RANGE = 2;
/** The blast's outer ring reaches this far, but only with line of sight (4.4). */
export const BOSS_BLAST_OUTER_RANGE = 6;
/** Actions between overload blasts: the timer is set to this when the boss enters phase 3 and after each blast (4.4). */
export const BOSS_OVERLOAD_CYCLE = 4;
/**
 * What `summonTimer` is set to after a summon: it counts the actions until the
 * next one, so summons happen every 4 actions (3, 2, 1, 0, summon). Entering
 * phase 2 sets it to 0, so the next action summons (4.4).
 * Step 6 adjustment package 3 (approved 2026-12-12): cycle 3 -> 4 actions, to
 * cut summon deaths and shorten phase 2 (suffocation) without lowering boss HP.
 */
export const BOSS_SUMMON_CYCLE = 3;

/** Log line when the dormant boss wakes. */
export const BOSS_ACTIVATES_MESSAGE = 'CORE OVERSEER 啟動了。';
/** Log line when the boss locks the player's position. */
export const BOSS_LOCK_MESSAGE = 'CORE OVERSEER 鎖定了你的位置。';
/** Log line when the boss summons a drone. */
export const BOSS_SUMMON_MESSAGE = 'CORE OVERSEER 召喚了 Security Drone。';
/** Log line when the overload detonates (the damage, if any, is logged on its own line). */
export const BOSS_DETONATE_MESSAGE = 'CORE OVERSEER 的核心引爆了！';
/** Log line when the boss is defeated (4.3). */
export const BOSS_DEFEATED_MESSAGE = '核心停止運作，出口解鎖。';
/** Note on a hit the phase 2 summon shield halved. */
export const HALVED_NOTE = '（召喚物護盾，傷害減半）';

/** The boss's phase from its current HP: whole-number arithmetic on the max-HP percentages of 4.2. */
export function bossPhaseFor(hp: number, maxHp: number): BossPhase {
  if (hp * 100 > maxHp * 60) return 1;
  if (hp * 100 > maxHp * 30) return 2;
  return 3;
}

/** What the boss really takes from a hit of `damage`: in phase 2, halved (rounded down, minimum 1) while a summon lives (4.4). */
export function damageToBoss(state: GameState, damage: number): number {
  if (state.boss === null || state.boss.phase !== 2) return damage;
  if (!state.enemies.some((enemy) => enemy.summoned)) return damage;
  return Math.max(MIN_DAMAGE, Math.floor(damage / 2));
}

export interface BossHit {
  /** The state after the hit; no new log lines yet. */
  state: GameState;
  /** Damage actually dealt (after the phase 2 halving). */
  damage: number;
  /** Whether the phase 2 summon shield halved this hit. */
  halved: boolean;
  /** The boss's HP after the hit (0 when defeated). */
  hp: number;
  defeated: boolean;
  /** Log lines to append after the hit line, in order: phase entries, then the defeat line. */
  notes: string[];
}

/**
 * One player hit on the boss, in the order of 4.3: halve the damage, take the
 * HP, and when the boss is left standing, work out the new phase and apply
 * every crossed phase's entry effect in order (a one-shot jump from phase 1
 * to 3 applies phase 2's, then phase 3's). A killing hit applies none of
 * them: no summon, no overload, just the defeat — the summons go with it, and
 * there is no experience and no drop. Never mutates `state`.
 */
export function hitBoss(state: GameState, target: Enemy, damage: number): BossHit {
  // A boss that is hit wakes in the same action (step 6 review, point 1): waking only when the player stands in
  // the room must not leave a boss shot from outside the room harmless. A killing hit needs no wake-up line.
  const sleeping = state.boss !== null && state.boss.dormant;
  const awake: GameState = sleeping ? { ...state, boss: { ...state.boss!, dormant: false } } : state;
  const result = resolveBossHit(awake, target, damage);
  return sleeping && !result.defeated ? { ...result, notes: [BOSS_ACTIVATES_MESSAGE, ...result.notes] } : result;
}

function resolveBossHit(state: GameState, target: Enemy, damage: number): BossHit {
  const boss = state.boss;
  const halved = boss !== null && boss.phase === 2 && state.enemies.some((enemy) => enemy.summoned);
  const dealt = halved ? Math.max(MIN_DAMAGE, Math.floor(damage / 2)) : damage;
  const hp = applyDamage(target.hp, dealt);
  if (hp === 0) {
    const next: GameState = {
      ...state,
      enemies: state.enemies.filter((enemy) => enemy.kind !== 'overseer' && !enemy.summoned),
      floorBossDefeated: true,
      bossEncounter: 'defeated',
      boss: null,
    };
    return { state: next, damage: dealt, halved, hp: 0, defeated: true, notes: [BOSS_DEFEATED_MESSAGE] };
  }
  // A boss without boss state is a corrupt save, not a state the game builds;
  // treat the hit as an ordinary one rather than crashing.
  if (boss === null) {
    return { state: alertEnemy(state, target, hp), damage: dealt, halved, hp, defeated: false, notes: [] };
  }
  const newPhase = bossPhaseFor(hp, target.maxHp);
  if (newPhase <= boss.phase) {
    return { state: alertEnemy(state, target, hp), damage: dealt, halved, hp, defeated: false, notes: [] };
  }
  let next = alertEnemy(state, target, hp);
  let bossNext: BossState = { ...boss };
  const notes: string[] = [];
  for (let phase = boss.phase + 1; phase <= newPhase; phase++) {
    if (phase === 2) {
      // The next action summons; the lock it already has is kept.
      bossNext = { ...bossNext, phase: 2, summonTimer: 0 };
      notes.push('CORE OVERSEER 進入第二階段。');
    } else {
      // The core is exposed: the lock is cleared, the overload starts at 4, and its defense drops to 0.
      bossNext = { ...bossNext, phase: 3, telegraph: null, overloadTimer: BOSS_OVERLOAD_CYCLE };
      next = { ...next, enemies: next.enemies.map((enemy) => (enemy.id === target.id ? { ...enemy, defense: 0 } : enemy)) };
      notes.push('CORE OVERSEER 進入第三階段。');
    }
  }
  return { state: { ...next, boss: bossNext }, damage: dealt, halved, hp, defeated: false, notes };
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

  // A summoned drone is the boss's minion: no experience, no drop, no level-up (docs/PHASE4_PLAN.md 4.4).
  if (target.summoned) return { state: next, note };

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
  const spent = {
    ...player,
    attacksLeft: player.attacksLeft - 1,
    ...(energyCost > 0 ? { stats: { ...player.stats, energy: player.stats.energy - energyCost } } : {}),
  };
  const afterSpend: GameState = { ...state, player: spent, rngState };

  // The boss has its own damage order (docs/PHASE4_PLAN.md 4.3): halving, phase
  // changes and the defeat all happen here, never through defeatEnemy.
  if (target.kind === 'overseer') {
    const bossHit = hitBoss(afterSpend, target, damage);
    const hit = `你攻擊 ${name}，造成 ${bossHit.damage} 點傷害${crit ? '（暴擊！）' : ''}${bossHit.halved ? HALVED_NOTE : ''}${
      bossHit.defeated ? '，擊敗了它！' : `（剩餘 HP ${bossHit.hp}/${target.maxHp}）。`
    }`;
    let next: GameState = { ...bossHit.state, log: appendLog(bossHit.state, hit) };
    for (const note of bossHit.notes) next = { ...next, log: appendLog(next, note) };
    return next;
  }

  const hp = applyDamage(target.hp, damage);
  const hit = `你攻擊 ${name}，造成 ${damage} 點傷害${crit ? '（暴擊！）' : ''}${guarded ? GUARDED_NOTE : ''}`;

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
  // The boss never follows the ordinary plan: it stands still and acts by its own phase rules (4.4).
  if (enemy.kind === 'overseer') return applyBossAction(state, enemy);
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
  const hit = hitPlayer(next, enemy.attack);
  const absorbed = hit.absorbed > 0 ? `，護盾吸收了 ${hit.absorbed} 點` : '';
  next = { ...hit.state, log: appendLog(hit.state, `${name} 攻擊你，造成 ${hit.damage} 點傷害${absorbed}（HP ${hit.hp}/${player.stats.maxHp}）。`) };
  return hit.hp > 0 ? next : defeatPlayer(next, 'enemy');
}

/**
 * Damage the player really takes from one enemy hit of `rawAttack`: the
 * effective defense applies (minimum 1), then an Energy Shield spends energy
 * to soften it — but only when that actually softens it (not a hit already at
 * the minimum), and never below 1. No log line and no defeat: the caller logs
 * the hit and ends the run when the player is down. The boss's shots, melee
 * and blasts go through this too, so every enemy hit is softened the same way.
 */
export function hitPlayer(state: GameState, rawAttack: number): { state: GameState; damage: number; hp: number; absorbed: number } {
  const { player } = state;
  const hit = calculateDamage(rawAttack, effectiveStats(player).defense);
  const shield = player.equipment.armor === null ? null : ARMOR_DEFS[player.equipment.armor];
  const shielded =
    shield !== null && shield.shieldEnergyCost > 0 && player.stats.energy >= shield.shieldEnergyCost && hit > MIN_DAMAGE;
  const damage = shielded ? Math.max(MIN_DAMAGE, hit - shield.shieldReduction) : hit;
  const energy = shielded ? player.stats.energy - shield.shieldEnergyCost : player.stats.energy;
  const hp = applyDamage(player.stats.hp, damage);
  return {
    state: { ...state, player: { ...player, stats: { ...player.stats, hp, energy } } },
    damage,
    hp,
    absorbed: shielded ? hit - damage : 0,
  };
}

/**
 * The enemy phase: every enemy acts once, in ascending id order, each on the
 * state the previous one left behind. It stops as soon as the player is down.
 * With no enemies it returns `state` itself, so a game without enemies plays
 * exactly as before. Uses no randomness and never mutates `state`.
 */
export function runEnemyPhase(state: GameState): GameState {
  if (state.enemies.length === 0) return state;
  // The dormant boss wakes at the start of the phase, before any enemy acts (4.1).
  let current = activateBoss(state);
  for (const { id } of state.enemies) {
    if (current.status !== 'playing') break;
    const enemy = current.enemies.find((candidate) => candidate.id === id);
    if (enemy) current = applyEnemyAction(current, enemy);
  }
  return current;
}

/**
 * The dormant boss wakes when the player stands in the boss room. Once awake it
 * never goes dormant again. (docs/PHASE4_PLAN.md 4.1; step 6 balance, approved
 * 2026-12-12: originally it also woke on sight within distance 8, which too often
 * meant waking mid-Guardian-fight outside the room, so activation is room-only.)
 */
function activateBoss(state: GameState): GameState {
  const boss = state.boss;
  if (boss === null || !boss.dormant) return state;
  const overseer = state.enemies.find((enemy) => enemy.id === boss.enemyId);
  if (overseer === undefined) return state;
  const inRoom = roomContains(getRoom(state.map, state.map.bossRoomId), state.player.position);
  if (!inRoom) return state;
  const next = { ...state, boss: { ...boss, dormant: false } };
  return { ...next, log: appendLog(next, BOSS_ACTIVATES_MESSAGE) };
}

/** The player's tile and its four neighbours, keeping only floor tiles: the phase 1 and 2 cross (4.4). */
function crossTiles(map: GameMap, center: Position): Position[] {
  const tiles = [
    center,
    { x: center.x, y: center.y - 1 },
    { x: center.x, y: center.y + 1 },
    { x: center.x - 1, y: center.y },
    { x: center.x + 1, y: center.y },
  ];
  return tiles.filter((tile) => getTile(map, tile) === 'floor');
}

/** One boss hit on the player, logged with its own wording; the run ends when the player is down. */
function bossHitPlayer(state: GameState, rawAttack: number, label: string): GameState {
  const { player } = state;
  const hit = hitPlayer(state, rawAttack);
  const absorbed = hit.absorbed > 0 ? `，護盾吸收了 ${hit.absorbed} 點` : '';
  const next = { ...hit.state, log: appendLog(hit.state, `${label}，造成 ${hit.damage} 點傷害${absorbed}（HP ${hit.hp}/${player.stats.maxHp}）。`) };
  return hit.hp > 0 ? next : defeatPlayer(next, 'enemy');
}

/**
 * The phase 1 and 2 cross lock (4.4): fire at the lock from last time — only
 * when the player is still on it and still in view — then lock again. Phase 1
 * locks every action; phase 2 only locks when the last lock was spent, so it
 * locks every other action. With no line of sight there is no lock at all.
 */
function bossLockAction(state: GameState, enemy: Enemy, boss: BossState): GameState {
  let next = state;
  const hadLock = boss.telegraph !== null;
  if (
    hadLock &&
    boss.telegraph!.some((tile) => samePosition(tile, next.player.position)) &&
    hasLineOfSight(next.map, enemy.position, next.player.position)
  ) {
    next = bossHitPlayer(next, BOSS_SHOT_DAMAGE, 'CORE OVERSEER 的鎖定開火');
    if (next.status !== 'playing') return next;
  }
  const relock = boss.phase === 1 || !hadLock;
  let telegraph: Position[] | null = null;
  if (relock && hasLineOfSight(next.map, enemy.position, next.player.position)) {
    const cross = crossTiles(next.map, next.player.position);
    if (cross.length > 0) {
      telegraph = cross;
      next = { ...next, log: appendLog(next, BOSS_LOCK_MESSAGE) };
    }
  }
  return { ...next, boss: { ...next.boss!, telegraph } };
}

/** A free floor tile next to the boss for a summon: the smallest y, then the smallest x. Null when there is none. */
function summonTile(state: GameState, bossPos: Position): Position | null {
  const taken = (pos: Position): boolean =>
    samePosition(pos, state.player.position) || state.enemies.some((enemy) => samePosition(enemy.position, pos));
  const neighbours = [
    { x: bossPos.x, y: bossPos.y - 1 },
    { x: bossPos.x - 1, y: bossPos.y },
    { x: bossPos.x + 1, y: bossPos.y },
    { x: bossPos.x, y: bossPos.y + 1 },
  ]
    .filter((pos) => getTile(state.map, pos) === 'floor' && !taken(pos))
    .sort((a, b) => a.y - b.y || a.x - b.x);
  return neighbours[0] ?? null;
}

/**
 * The phase 2 summon (4.4): every 4 actions one Security Drone appears on a
 * free floor tile next to the boss, at most two alive at once. When the cap is
 * reached or there is no tile, the summon is skipped but the timer resets all
 * the same. The drone gives no experience and drops nothing (see defeatEnemy).
 */
function bossSummon(state: GameState, enemy: Enemy, boss: BossState): GameState {
  if (boss.summonTimer > 0) return { ...state, boss: { ...boss, summonTimer: boss.summonTimer - 1 } };
  const reset: GameState = { ...state, boss: { ...boss, summonTimer: BOSS_SUMMON_CYCLE } };
  if (reset.enemies.filter((candidate) => candidate.summoned).length >= BOSS_LIMITS.summoned) return reset;
  const tile = summonTile(reset, enemy.position);
  if (tile === null) return reset;
  const drone: Enemy = { ...createEnemy('drone', reset.nextEnemyId, tile), summoned: true };
  const next: GameState = { ...reset, enemies: [...reset.enemies, drone], nextEnemyId: reset.nextEnemyId + 1 };
  return { ...next, log: appendLog(next, BOSS_SUMMON_MESSAGE) };
}

/**
 * The phase 3 action (4.4): a melee hit on an adjacent player, then the
 * overload countdown. At 0 it detonates — 15 within Manhattan distance 2 with
 * no line of sight needed, 6 at distance 3 to 6 with line of sight — and the
 * timer goes back to 4. An adjacent player takes both the melee hit and the
 * inner blast in the same action.
 */
function bossPhaseThreeAction(state: GameState, enemy: Enemy, boss: BossState): GameState {
  let next = state;
  if (manhattan(enemy.position, next.player.position) <= 1) {
    next = bossHitPlayer(next, BOSS_MELEE_DAMAGE, 'CORE OVERSEER 的近身攻擊');
    if (next.status !== 'playing') return next;
  }
  const timer = boss.overloadTimer - 1;
  if (timer > 0) return { ...next, boss: { ...next.boss!, overloadTimer: timer } };
  const reset: GameState = { ...next, boss: { ...next.boss!, overloadTimer: BOSS_OVERLOAD_CYCLE } };
  const detonated: GameState = { ...reset, log: appendLog(reset, BOSS_DETONATE_MESSAGE) };
  const distance = manhattan(enemy.position, detonated.player.position);
  if (distance <= BOSS_BLAST_INNER_RANGE) return bossHitPlayer(detonated, BOSS_BLAST_INNER_DAMAGE, 'CORE OVERSEER 的核心引爆');
  if (distance <= BOSS_BLAST_OUTER_RANGE && hasLineOfSight(detonated.map, enemy.position, detonated.player.position)) {
    return bossHitPlayer(detonated, BOSS_BLAST_OUTER_DAMAGE, 'CORE OVERSEER 的核心引爆');
  }
  return detonated;
}

/**
 * One boss action in the enemy phase, in ascending id order like every other
 * enemy (4.4). A dormant boss does nothing. Phase 2 summons first, then locks;
 * phase 3 never locks. Uses no randomness, so the enemy phase never changes
 * `rngState`.
 */
function applyBossAction(state: GameState, enemy: Enemy): GameState {
  const boss = state.boss;
  if (boss === null || boss.dormant) return state;
  if (boss.phase === 3) return bossPhaseThreeAction(state, enemy, boss);
  let next = state;
  if (boss.phase === 2) next = bossSummon(next, enemy, next.boss!);
  return bossLockAction(next, enemy, next.boss!);
}
