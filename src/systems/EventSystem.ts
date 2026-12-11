import { applyDamage, calculateDamage } from '../combat/DamageCalculator';
import { appendLog, type GameState } from '../core/GameState';
import type { Position } from '../core/geometry';
import { RandomGenerator } from '../core/RandomGenerator';
import { LOOT_WEIGHTS, MAX_LEVEL } from '../data/balance';
import { EVENT_DEFS, EVENT_OPTIONS, EVENT_TUNING, type EventKind, type EventOption } from '../data/events';
import { EQUIPMENT_IDS, itemName, type ConsumableId, type ItemId } from '../data/items';
import { CHIP_IDS, WEAPON_IDS } from '../data/weapons';
import { createEnemy } from '../entities/Enemy';
import { getRoom, getTile } from '../world/GameMap';
import { defeatPlayer } from './DefeatSystem';
import { grantExperience } from './ExperienceSystem';
import { addItem, countOf, removeItem } from './InventorySystem';
import { effectiveStats } from './StatsSystem';

/**
 * Random events (docs/PHASE4_PLAN.md 2). A pending event blocks every other
 * action until the player picks an option; the choice is resolved in one step,
 * in a fixed order: refuse an unusable option without any change; mark the room
 * resolved and clear the pending event; apply the resources; end the run if
 * that killed the player (no experience then); grant the experience. Choosing
 * does not advance the turn. Never mutates its input.
 */

/**
 * Seed of the stream behind one event room's chances and random rewards. A new
 * generator is made for every resolution, so the same room and the same option
 * always give the same result, whenever the game was saved or loaded; the run's
 * own `rngState` is never used.
 */
export function outcomeSeed(seed: string, floor: number, roomId: number): string {
  return `${seed}:event:${floor}:${roomId}:outcome`;
}

const T = EVENT_TUNING;

/**
 * Damage an event deals to the player: like an enemy hit, the player's
 * effective defense applies with a minimum of 1, unless the option ignores
 * defense. An event is not an attack, so an Energy Shield never triggers.
 */
export function eventDamage(state: GameState, raw: number, ignoresDefense: boolean): number {
  return ignoresDefense ? calculateDamage(raw, 0) : calculateDamage(raw, effectiveStats(state.player).defense);
}

/** The most HP an option can cost, counting a chance as the bad side; reads no outcome stream. */
export function eventWorstHpLoss(state: GameState, kind: EventKind, option: EventOption): number {
  const key = `${kind}:${option}`;
  switch (key) {
    case 'power-failure:B':
      return eventDamage(state, T.powerFailure.scrapDamage, true);
    case 'rogue-turret:A':
      return eventDamage(state, T.rogueTurret.hackFailDamage, false);
    case 'rogue-turret:B':
      return eventDamage(state, T.rogueTurret.smashDamage, false);
    case 'mystery-lab:A':
      return eventDamage(state, T.mysteryLab.serumDamage, false);
    case 'supply-crate:A':
      return eventDamage(state, T.supplyCrate.trapDamage, false);
    default:
      return 0;
  }
}

/** Why `option` cannot be chosen now, or null when it can. */
export function eventRefusal(state: GameState, option: EventOption): string | null {
  const pending = state.pendingEvent;
  if (pending === null) return '目前沒有待處理的事件。';
  if (!EVENT_OPTIONS.includes(option)) return '沒有這個選項。';
  const { energy } = state.player.stats;
  const needEnergy = (cost: number) => (energy < cost ? `能源不足（需要 ${cost}）。` : null);
  switch (`${pending.kind}:${option}`) {
    case 'power-failure:A':
      return needEnergy(T.powerFailure.repairEnergy);
    case 'trapped-survivor:A':
      return countOf(state.player.inventory, 'medkit') > 0 ? null : '沒有醫療包。';
    case 'rogue-turret:A':
      return needEnergy(T.rogueTurret.hackEnergy);
    case 'ai-malfunction:A':
      return needEnergy(T.aiMalfunction.rebootEnergy);
    default:
      return null;
  }
}

const log = (state: GameState, message: string): GameState => ({ ...state, log: appendLog(state, message) });

function hurt(state: GameState, raw: number, ignoresDefense: boolean): GameState {
  const damage = eventDamage(state, raw, ignoresDefense);
  const { stats } = state.player;
  const hp = applyDamage(stats.hp, damage);
  const next = { ...state, player: { ...state.player, stats: { ...stats, hp } } };
  return log(next, `受到 ${damage} 點傷害（HP ${hp}/${stats.maxHp}）。`);
}

function changeOxygen(state: GameState, amount: number): GameState {
  const { stats } = state.player;
  const oxygen = Math.max(0, Math.min(stats.maxOxygen, stats.oxygen + amount));
  const next = { ...state, player: { ...state.player, stats: { ...stats, oxygen } } };
  const sign = amount >= 0 ? `+${amount}` : `−${-amount}`;
  return log(next, `氧氣 ${sign}（氧氣 ${oxygen}/${stats.maxOxygen}）。`);
}

function spendEnergy(state: GameState, cost: number): GameState {
  const { stats } = state.player;
  const next = { ...state, player: { ...state.player, stats: { ...stats, energy: stats.energy - cost } } };
  return log(next, `消耗 ${cost} 能源。`);
}

/** Into the inventory as far as it fits (pickup rules); the rest lands on the player's tile with new ids. */
function receive(state: GameState, items: readonly ItemId[]): GameState {
  let next = state;
  for (const item of items) {
    const inventory = addItem(next.player.inventory, item);
    if (inventory !== null) {
      next = log({ ...next, player: { ...next.player, inventory } }, `獲得 ${itemName(item)}。`);
    } else {
      const dropped = { id: next.nextItemId, item, position: { ...next.player.position } };
      next = { ...next, groundItems: [...next.groundItems, dropped], nextItemId: next.nextItemId + 1 };
      next = log(next, `背包已滿，${itemName(item)} 留在地上。`);
    }
  }
  return next;
}

const CONSUMABLE_WEIGHTS: ReadonlyArray<[ConsumableId, number]> = [
  ['medkit', LOOT_WEIGHTS.medkit],
  ['oxygen-canister', LOOT_WEIGHTS['oxygen-canister']],
  ['energy-cell', LOOT_WEIGHTS['energy-cell']],
  ['rebreather', LOOT_WEIGHTS.rebreather],
];

function pickConsumable(rng: RandomGenerator): ConsumableId {
  const total = CONSUMABLE_WEIGHTS.reduce((sum, [, weight]) => sum + weight, 0);
  let roll = rng.int(1, total);
  for (const [id, weight] of CONSUMABLE_WEIGHTS) {
    roll -= weight;
    if (roll <= 0) return id;
  }
  return CONSUMABLE_WEIGHTS[CONSUMABLE_WEIGHTS.length - 1]![0];
}

/** `percent` in 100 for the chance to come true. */
const roll = (rng: RandomGenerator, percent: number): boolean => rng.int(1, 100) <= percent;

/** Every ordinary enemy (not the boss, not a summon) goes back to idle and forgets the player. */
function calmEnemies(state: GameState): GameState {
  const enemies = state.enemies.map((enemy) =>
    enemy.kind === 'overseer' || enemy.summoned ? enemy : { ...enemy, aiState: 'idle' as const, lastSeen: null, searchTurnsLeft: 0 },
  );
  return log({ ...state, enemies }, '系統重啟，敵人回到待命。');
}

/** A chasing Security Drone on a free floor tile of the event room, drawn from the outcome stream. */
function spawnDrone(state: GameState, roomId: number, rng: RandomGenerator): GameState {
  const room = getRoom(state.map, roomId);
  const taken = (pos: Position) =>
    (pos.x === state.player.position.x && pos.y === state.player.position.y) ||
    state.enemies.some((enemy) => enemy.position.x === pos.x && enemy.position.y === pos.y);
  const free: Position[] = [];
  for (let y = room.y; y < room.y + room.h; y++) {
    for (let x = room.x; x < room.x + room.w; x++) {
      if (getTile(state.map, { x, y }) === 'floor' && !taken({ x, y })) free.push({ x, y });
    }
  }
  if (free.length === 0) return log(state, '沒有空位，Security Drone 沒有出現。');
  const tile = free[rng.int(0, free.length - 1)]!;
  const drone = { ...createEnemy('drone', state.nextEnemyId, tile), aiState: 'chase' as const, lastSeen: { ...state.player.position } };
  return log({ ...state, enemies: [...state.enemies, drone], nextEnemyId: state.nextEnemyId + 1 }, 'Security Drone 啟動，開始追擊你！');
}

/** Step 3 of the resolution: the option's resources, and the experience it would grant afterwards. */
function applyOption(state: GameState, kind: EventKind, option: EventOption, rng: RandomGenerator, roomId: number): { state: GameState; xp: number } {
  let s = state;
  switch (`${kind}:${option}`) {
    case 'power-failure:A':
      s = spendEnergy(s, T.powerFailure.repairEnergy);
      return { state: changeOxygen(s, T.powerFailure.repairOxygen), xp: 0 };
    case 'power-failure:B':
      s = hurt(s, T.powerFailure.scrapDamage, true);
      return { state: receive(s, Array.from({ length: T.powerFailure.scrapCells }, () => 'energy-cell' as const)), xp: 0 };
    case 'trapped-survivor:A': {
      s = { ...s, player: { ...s.player, inventory: removeItem(s.player.inventory, 'medkit')! } };
      s = log(s, '用掉 1 個 Medkit。');
      const item = EQUIPMENT_IDS[rng.int(0, EQUIPMENT_IDS.length - 1)]!;
      return { state: receive(s, [item]), xp: T.trappedSurvivor.rescueXp };
    }
    case 'trapped-survivor:B':
      return { state: receive(s, Array.from({ length: T.trappedSurvivor.lootCanisters }, () => 'oxygen-canister' as const)), xp: 0 };
    case 'rogue-turret:A': {
      s = spendEnergy(s, T.rogueTurret.hackEnergy);
      if (roll(rng, T.rogueTurret.hackSuccessPercent)) return { state: log(s, '駭入成功。'), xp: T.rogueTurret.hackXp };
      return { state: hurt(log(s, '駭入失敗，砲塔開火！'), T.rogueTurret.hackFailDamage, false), xp: 0 };
    }
    case 'rogue-turret:B': {
      s = hurt(s, T.rogueTurret.smashDamage, false);
      return { state: receive(s, [WEAPON_IDS[rng.int(0, WEAPON_IDS.length - 1)]!]), xp: 0 };
    }
    case 'rogue-turret:C':
      return { state: changeOxygen(s, -T.rogueTurret.detourOxygen), xp: 0 };
    case 'mystery-lab:A': {
      if (!roll(rng, T.mysteryLab.serumPercent)) return { state: hurt(log(s, '血清有毒！'), T.mysteryLab.serumDamage, false), xp: 0 };
      const { stats } = s.player;
      const maxHp = stats.maxHp + T.mysteryLab.serumMaxHp;
      const hp = Math.min(maxHp, stats.hp + T.mysteryLab.serumMaxHp);
      s = { ...s, player: { ...s.player, stats: { ...stats, maxHp, hp } } };
      return { state: log(s, `血清見效：最大 HP +${T.mysteryLab.serumMaxHp}（HP ${hp}/${maxHp}）。`), xp: 0 };
    }
    case 'mystery-lab:B':
      return { state: receive(s, [CHIP_IDS[rng.int(0, CHIP_IDS.length - 1)]!]), xp: 0 };
    case 'supply-crate:A': {
      const trapped = roll(rng, T.supplyCrate.trapPercent);
      const items = Array.from({ length: T.supplyCrate.openItems }, () => pickConsumable(rng));
      if (trapped) s = hurt(log(s, '補給箱裡有陷阱！'), T.supplyCrate.trapDamage, false);
      return { state: receive(s, items), xp: 0 };
    }
    case 'supply-crate:B':
      return { state: receive(s, Array.from({ length: T.supplyCrate.carefulItems }, () => pickConsumable(rng))), xp: 0 };
    case 'ai-malfunction:A':
      return { state: calmEnemies(spendEnergy(s, T.aiMalfunction.rebootEnergy)), xp: 0 };
    case 'ai-malfunction:B':
      return { state: spawnDrone(s, roomId, rng), xp: T.aiMalfunction.shutdownXp };
    default:
      return { state: log(s, '什麼也沒發生。'), xp: 0 };
  }
}

/** The player's answer to the pending event. */
export function chooseEvent(state: GameState, option: EventOption): GameState {
  // 1. An unusable option (or no pending event) is refused without any other change.
  const refusal = eventRefusal(state, option);
  if (refusal !== null || state.pendingEvent === null) return log(state, refusal ?? '目前沒有待處理的事件。');
  const { roomId, kind } = state.pendingEvent;
  const def = EVENT_DEFS[kind];

  // 2. The room is resolved and the dialog closed before anything is handed out.
  let next: GameState = {
    ...state,
    pendingEvent: null,
    events: state.events.map((event) => (event.roomId === roomId ? { ...event, resolved: true } : event)),
  };
  next = log(next, `${def.title}：${def.options[option].label}。`);

  // 3. Resources (HP, oxygen, energy, items, a spawned enemy), from this room's own outcome stream.
  const rng = new RandomGenerator(outcomeSeed(state.seed, state.floor, roomId));
  const applied = applyOption(next, kind, option, rng, roomId);
  next = applied.state;

  // 4. A death here ends the run: no experience, no level-up, no skill offer.
  if (next.player.stats.hp <= 0) return defeatPlayer(next, 'event');

  // 5. Experience last, so a skill offer can only appear once the event is closed.
  if (applied.xp <= 0) return next;
  // Same wording as a kill: a player at the level cap gains nothing and gets no line about it.
  const capped = next.player.stats.level >= MAX_LEVEL;
  const gain = grantExperience(next, applied.xp);
  next = gain.state;
  let note = capped ? '' : `獲得 ${applied.xp} 點經驗。`;
  if (gain.newLevel !== null) {
    note += `升到 Lv ${gain.newLevel}！`;
    if (next.player.skillOffer !== null) note += '請選擇技能。';
  }
  return note === '' ? next : log(next, note);
}
