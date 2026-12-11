/**
 * Save migrations. The defaults written here are historical facts about each
 * format, so they are literal values and never reference game constants or data
 * tables (a test checks that this file has no runtime imports from them):
 * retuning the game must not change what an old save becomes.
 */

/** Upgrades the raw `state` of a save written by version `from` into version `from + 1`. */
export type Migration = (state: unknown) => unknown;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * v1 → v2 (Phase 2): adds the enemy list, the enemy id counter and the
 * player's per-turn attack allowance. An in-progress v1 run becomes a floor
 * with no enemies (docs/PHASE2_PLAN.md, section 8, item 1). Never mutates its
 * input; throws on a shape it cannot upgrade, which the caller reports as a
 * failed migration and leaves the original data untouched.
 */
export const migrateV1ToV2: Migration = (state) => {
  if (!isRecord(state)) throw new TypeError('v1 state is not an object');
  if (!isRecord(state.player)) throw new TypeError('v1 state.player is not an object');
  return {
    ...state,
    enemies: [],
    nextEnemyId: 1,
    player: { ...state.player, attacksLeft: 1 },
  };
};

/**
 * v2 → v3 (Phase 3): adds equipment, inventory, skills, timed effects, the item
 * action allowance, ground items and the reason a run was lost. A v2 run keeps
 * its level and experience untouched, has nothing equipped or carried, and no
 * items lie on its floor (docs/PHASE3_PLAN.md, section 12.2). The only way a v2
 * run could be lost was an enemy, so lost saves get `lostReason: 'enemy'`.
 * Never mutates its input; throws on a shape it cannot upgrade.
 */
export const migrateV2ToV3: Migration = (state) => {
  if (!isRecord(state)) throw new TypeError('v2 state is not an object');
  if (!isRecord(state.player)) throw new TypeError('v2 state.player is not an object');
  return {
    ...state,
    groundItems: [],
    nextItemId: 1,
    lostReason: state.status === 'lost' ? 'enemy' : null,
    player: {
      ...state.player,
      equipment: { weapon: null, armor: null, chip: null },
      inventory: [],
      skills: [],
      skillPicks: 0,
      skillOffer: null,
      effects: [],
      itemUsesLeft: 1,
    },
  };
};

/**
 * v3 → v4 (Phase 4): adds the floor's events, the pending event, the boss and
 * where the boss fight stands, and marks every enemy as not summoned. A v3 floor
 * gets no events and no Guardian (docs/PHASE4_PLAN.md 7.2, like v2 floors got no
 * items); its boss is spawned later ('pending') unless it is already beaten.
 * Never mutates its input; throws on a shape it cannot upgrade.
 */
export const migrateV3ToV4: Migration = (state) => {
  if (!isRecord(state)) throw new TypeError('v3 state is not an object');
  if (!isRecord(state.player)) throw new TypeError('v3 state.player is not an object');
  const enemies = Array.isArray(state.enemies)
    ? state.enemies.map((enemy: unknown) => (isRecord(enemy) ? { ...enemy, summoned: false } : enemy))
    : state.enemies;
  return {
    ...state,
    enemies,
    events: [],
    pendingEvent: null,
    boss: null,
    bossEncounter: state.floorBossDefeated === true ? 'defeated' : 'pending',
  };
};

/** migrations[n] upgrades v(n) → v(n+1). */
export const MIGRATIONS: Readonly<Record<number, Migration>> = {
  1: migrateV1ToV2,
  2: migrateV2ToV3,
  3: migrateV3ToV4,
};
