/** Every hit does at least this much, so combat can never stall at 0 damage. */
export const MIN_DAMAGE = 1;

/** Ceiling on a single hit. */
export const MAX_DAMAGE = 999;

function requireFinite(value: number, name: string): void {
  if (!Number.isFinite(value)) {
    throw new RangeError(`${name} must be a finite number, got ${value}`);
  }
}

/**
 * Damage of one hit: `attack - defense`, clamped to MIN_DAMAGE..MAX_DAMAGE.
 * Always a whole number: the inputs are floored first, because attack and
 * defense may become fractional later (equipment, chips) while hp must stay an
 * integer for the save format.
 */
export function calculateDamage(attack: number, defense: number): number {
  requireFinite(attack, 'attack');
  requireFinite(defense, 'defense');
  const raw = Math.floor(attack) - Math.floor(defense);
  return Math.min(MAX_DAMAGE, Math.max(MIN_DAMAGE, raw));
}

/** Health after taking `damage`; whole numbers in, whole number out, never below 0. */
export function applyDamage(hp: number, damage: number): number {
  requireFinite(hp, 'hp');
  requireFinite(damage, 'damage');
  if (damage < 0) {
    throw new RangeError(`damage must not be negative, got ${damage}`);
  }
  return Math.max(0, Math.floor(hp) - Math.floor(damage));
}
