/**
 * Equipment tables: weapons, armor and chips. The numbers are starting values
 * (docs/PHASE3_PLAN.md, section 3); balancing happens in step 6.
 *
 * Ids are stable strings that saves refer to. Published ids may be added to
 * but never removed or renamed without a new save version and a migration.
 */

export type WeaponId = 'plasma-pistol' | 'assault-rifle' | 'energy-blade' | 'railgun';
export type ArmorId = 'light-armor' | 'heavy-armor' | 'energy-shield';
export type ChipId = 'damage-boost' | 'oxygen-efficiency' | 'critical-chance' | 'energy-recovery';

export const WEAPON_IDS: readonly WeaponId[] = ['plasma-pistol', 'assault-rifle', 'energy-blade', 'railgun'];
export const ARMOR_IDS: readonly ArmorId[] = ['light-armor', 'heavy-armor', 'energy-shield'];
export const CHIP_IDS: readonly ChipId[] = ['damage-boost', 'oxygen-efficiency', 'critical-chance', 'energy-recovery'];

export interface WeaponDef {
  name: string;
  /** Added to the player's base attack. */
  attackBonus: number;
  /** Attack range in tiles (Manhattan). */
  range: number;
  /** Ranged weapons (range above 1) also need a clear line of sight. */
  needsLineOfSight: boolean;
  attacksPerTurn: number;
  /** Energy spent per attack. */
  energyCost: number;
}

export interface ArmorDef {
  name: string;
  defenseBonus: number;
  /** Subtracted from movement (never below 1 in effect). */
  movementPenalty: number;
  /** Energy spent when the shield triggers; 0 means the armor has no shield. */
  shieldEnergyCost: number;
  /** Damage removed by a triggered shield (the damage never drops below 1). */
  shieldReduction: number;
}

export interface ChipDef {
  name: string;
  attackBonus: number;
  /** Percent chance of a critical hit (0 = never; then no random number is drawn). */
  critChance: number;
  /** Energy regained at the end of every turn. */
  energyRegen: number;
  /** Oxygen is drained only every n-th turn (1 = every turn). */
  oxygenDrainEvery: number;
}

export const WEAPON_DEFS: Readonly<Record<WeaponId, WeaponDef>> = {
  'plasma-pistol': { name: 'Plasma Pistol', attackBonus: 2, range: 3, needsLineOfSight: true, attacksPerTurn: 1, energyCost: 0 },
  'assault-rifle': { name: 'Assault Rifle', attackBonus: 0, range: 4, needsLineOfSight: true, attacksPerTurn: 2, energyCost: 0 },
  'energy-blade': { name: 'Energy Blade', attackBonus: 4, range: 1, needsLineOfSight: false, attacksPerTurn: 1, energyCost: 0 },
  railgun: { name: 'Railgun', attackBonus: 9, range: 6, needsLineOfSight: true, attacksPerTurn: 1, energyCost: 3 },
};

export const ARMOR_DEFS: Readonly<Record<ArmorId, ArmorDef>> = {
  'light-armor': { name: 'Light Armor', defenseBonus: 1, movementPenalty: 0, shieldEnergyCost: 0, shieldReduction: 0 },
  'heavy-armor': { name: 'Heavy Armor', defenseBonus: 3, movementPenalty: 1, shieldEnergyCost: 0, shieldReduction: 0 },
  'energy-shield': { name: 'Energy Shield', defenseBonus: 0, movementPenalty: 0, shieldEnergyCost: 2, shieldReduction: 3 },
};

export const CHIP_DEFS: Readonly<Record<ChipId, ChipDef>> = {
  'damage-boost': { name: 'Damage Boost', attackBonus: 2, critChance: 0, energyRegen: 0, oxygenDrainEvery: 1 },
  'oxygen-efficiency': { name: 'Oxygen Efficiency', attackBonus: 0, critChance: 0, energyRegen: 0, oxygenDrainEvery: 2 },
  'critical-chance': { name: 'Critical Chance', attackBonus: 0, critChance: 15, energyRegen: 0, oxygenDrainEvery: 1 },
  'energy-recovery': { name: 'Energy Recovery', attackBonus: 0, critChance: 0, energyRegen: 1, oxygenDrainEvery: 1 },
};
