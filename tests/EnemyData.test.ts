import { describe, expect, it } from 'vitest';
import { ENEMY_DEFS, ENEMY_KINDS, SEARCH_TURNS } from '../src/data/enemies';
import { createEnemy } from '../src/entities/Enemy';
import { ENEMY_LIMITS } from '../src/systems/SaveSchema';

describe('enemy stat table', () => {
  it('defines every kind exactly once', () => {
    expect(ENEMY_KINDS).toEqual(['drone', 'robot', 'mutant', 'hunter']);
    expect(Object.keys(ENEMY_DEFS).sort()).toEqual([...ENEMY_KINDS].sort());
  });

  it('Hunter: speed 3 (below the player movement of 4) and path-based sensing up to 20', () => {
    expect(ENEMY_DEFS.hunter).toMatchObject({ speed: 3, senseMode: 'path', senseRange: 20, range: 1, cooldown: 0 });
  });

  it('the other enemies sense by sight', () => {
    for (const kind of ['drone', 'robot', 'mutant'] as const) {
      expect(ENEMY_DEFS[kind].senseMode).toBe('sight');
    }
  });

  it('Drone is the only ranged, cooling-down enemy', () => {
    expect(ENEMY_DEFS.drone).toMatchObject({ range: 4, cooldown: 1 });
    for (const kind of ['robot', 'mutant', 'hunter'] as const) {
      expect(ENEMY_DEFS[kind]).toMatchObject({ range: 1, cooldown: 0 });
    }
  });

  it('keeps every value inside the bounds a save file is allowed to hold', () => {
    for (const def of Object.values(ENEMY_DEFS)) {
      expect(def.hp).toBeGreaterThanOrEqual(ENEMY_LIMITS.maxHp.min);
      expect(def.hp).toBeLessThanOrEqual(ENEMY_LIMITS.maxHp.max);
      for (const key of ['attack', 'defense', 'speed', 'range', 'senseRange', 'cooldown'] as const) {
        expect(Number.isInteger(def[key]), key).toBe(true);
        expect(def[key], key).toBeGreaterThanOrEqual(ENEMY_LIMITS[key].min);
        expect(def[key], key).toBeLessThanOrEqual(ENEMY_LIMITS[key].max);
      }
      expect(def.xpReward).toBeGreaterThanOrEqual(0);
    }
  });

  it('the search countdown is a positive integer', () => {
    expect(Number.isInteger(SEARCH_TURNS)).toBe(true);
    expect(SEARCH_TURNS).toBeGreaterThan(0);
  });
});

describe('createEnemy', () => {
  it.each(ENEMY_KINDS)('creates a full-health, idle %s that remembers nothing', (kind) => {
    const def = ENEMY_DEFS[kind];
    const enemy = createEnemy(kind, 7, { x: 3, y: 4 });
    expect(enemy).toEqual({
      id: 7,
      kind,
      position: { x: 3, y: 4 },
      hp: def.hp,
      maxHp: def.hp,
      attack: def.attack,
      defense: def.defense,
      speed: def.speed,
      range: def.range,
      cooldown: def.cooldown,
      cooldownLeft: 0,
      senseMode: def.senseMode,
      senseRange: def.senseRange,
      aiState: 'idle',
      lastSeen: null,
      searchTurnsLeft: 0,
      // Requirement change (Phase 4, docs/PHASE4_PLAN.md 7.1 and section 11 item 5, approved by the user):
      // every enemy now carries `summoned`, false for every enemy createEnemy makes. Was: no such field.
      summoned: false,
    });
  });

  it('copies the position instead of sharing the caller object', () => {
    const position = { x: 1, y: 1 };
    const enemy = createEnemy('robot', 1, position);
    position.x = 99;
    expect(enemy.position).toEqual({ x: 1, y: 1 });
  });

  it('survives a JSON round trip unchanged (plain data only)', () => {
    const enemy = createEnemy('hunter', 2, { x: 5, y: 6 });
    expect(JSON.parse(JSON.stringify(enemy))).toEqual(enemy);
  });
});
