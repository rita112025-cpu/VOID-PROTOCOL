import type { Position } from '../core/geometry';
import type { EffectKind, ItemId } from '../data/items';
import type { SkillId } from '../data/skills';
import type { ArmorId, ChipId, WeaponId } from '../data/weapons';

export interface PlayerStats {
  hp: number;
  maxHp: number;
  oxygen: number;
  maxOxygen: number;
  energy: number;
  maxEnergy: number;
  attack: number;
  defense: number;
  /** Tiles the player may move per turn. */
  movement: number;
  level: number;
  experience: number;
}

export interface Equipment {
  weapon: WeaponId | null;
  armor: ArmorId | null;
  chip: ChipId | null;
}

/** One inventory slot. Consumables stack; each piece of equipment takes its own slot (count 1). */
export interface InventoryStack {
  item: ItemId;
  count: number;
}

export interface LearnedSkill {
  id: SkillId;
  level: number;
}

export interface ActiveEffect {
  kind: EffectKind;
  turnsLeft: number;
}

export interface PlayerState {
  position: Position;
  stats: PlayerStats;
  movesLeft: number;
  /** Attacks still available this turn; reset by ending the turn. */
  attacksLeft: number;
  equipment: Equipment;
  inventory: InventoryStack[];
  skills: LearnedSkill[];
  /** Skill choices earned by leveling up and not yet made. */
  skillPicks: number;
  /** The skills currently offered, or null. While set, only choosing a skill is allowed. */
  skillOffer: SkillId[] | null;
  effects: ActiveEffect[];
  /** Item actions (use, equip, unequip) still available this turn. */
  itemUsesLeft: number;
}

/** Reach of the unarmed attack (Manhattan distance); a weapon replaces it. */
export const BASE_ATTACK_RANGE = 1;

/** Attacks the player may make per turn. */
export const ATTACKS_PER_TURN = 1;

/** Item actions (use, equip, unequip) per turn. */
export const ITEM_USES_PER_TURN = 1;

export const BASE_PLAYER_STATS: Readonly<PlayerStats> = {
  hp: 30,
  maxHp: 30,
  oxygen: 60,
  maxOxygen: 60,
  energy: 20,
  maxEnergy: 20,
  attack: 5,
  defense: 1,
  movement: 4,
  level: 1,
  experience: 0,
};

export function createPlayer(position: Position): PlayerState {
  return {
    position: { ...position },
    stats: { ...BASE_PLAYER_STATS },
    movesLeft: BASE_PLAYER_STATS.movement,
    attacksLeft: ATTACKS_PER_TURN,
    equipment: { weapon: null, armor: null, chip: null },
    inventory: [],
    skills: [],
    skillPicks: 0,
    skillOffer: null,
    effects: [],
    itemUsesLeft: ITEM_USES_PER_TURN,
  };
}
