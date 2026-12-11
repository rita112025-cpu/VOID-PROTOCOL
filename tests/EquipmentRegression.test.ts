import { describe, expect, it } from 'vitest';
import { calculateDamage } from '../src/combat/DamageCalculator';
import { nearestTarget } from '../src/combat/targeting';
import { applyAction, startRun } from '../src/core/GameEngine';
import { ATTACKS_PER_TURN, ITEM_USES_PER_TURN } from '../src/entities/Player';
import { DIRECTIONS } from '../src/core/geometry';
import { effectiveStats } from '../src/systems/StatsSystem';
import { SKILL_DEFS } from '../src/data/skills';
import { progressAfter } from './helpers/experience';
import { enemyDef } from '../src/data/enemies';
import { SPEC_SEEDS } from './fixtures/seeds';

/**
 * With nothing equipped the new, equipment-aware engine must play exactly like
 * Phase 2: the same numbers, no random draws, nothing extra. A scripted run per
 * seed checks every step against the plain base values.
 */
let attacksChecked = 0;

describe('a player with no equipment plays as in Phase 2 (seeds 1..100)', () => {
  it.each(SPEC_SEEDS)('seed %s', (seed) => {
    let state = startRun(seed);
    const startRng = state.rngState;
    const startStats = structuredClone(state.player.stats);
    let xpEarned = 0;

    for (let i = 0; i < 30; i++) {
      const before = state;
      const targetId = nearestTarget(state);
      if (state.player.skillOffer !== null) {
        // Since step 6b a kill can level up; the offer is answered first (the first skill), then play goes on.
        state = applyAction(state, { type: 'chooseSkill', skill: state.player.skillOffer[0]! });
      } else if (targetId !== null && i % 3 === 0) {
        state = applyAction(state, { type: 'attack', targetId });
        if (before.player.attacksLeft > 0) {
          const target = before.enemies.find((e) => e.id === targetId)!;
          const after = state.enemies.find((e) => e.id === targetId);
          attacksChecked += 1;
          // Phase 4: enemyDef covers the special kinds too (same rows for the ordinary ones); type-only change.
          if (after === undefined) xpEarned += enemyDef(target.kind).xpReward;
          const dealt = target.hp - (after?.hp ?? 0);
          expect(dealt, `${seed} step ${i}`).toBe(Math.min(target.hp, calculateDamage(before.player.stats.attack, target.defense)));
        }
      } else if (i % 5 === 4) {
        state = applyAction(state, { type: 'endTurn' });
        if (state.status === 'playing' && state.turn > before.turn) {
          expect(state.player.movesLeft).toBe(startStats.movement);
          expect(state.player.attacksLeft).toBe(ATTACKS_PER_TURN);
          expect(state.player.itemUsesLeft).toBe(ITEM_USES_PER_TURN);
        }
      } else {
        state = applyAction(state, { type: 'move', direction: DIRECTIONS[(i * 7) % 4]! });
      }
      if (state.status !== 'playing') break;

      const effective = effectiveStats(state.player);
      expect(effective.attack).toBe(state.player.stats.attack);
      expect(effective.defense).toBe(state.player.stats.defense);
      expect(effective.movement).toBe(state.player.stats.movement);
      expect(effective.attacksPerTurn).toBe(ATTACKS_PER_TURN);
      expect(state.player.equipment).toEqual({ weapon: null, armor: null, chip: null });
      expect(state.rngState).toBe(startRng);
    }
    // Base numbers only ever change through damage taken (hp), oxygen draining (one per turn), experience
    // from kills and what that experience brings (level-ups; the passive skills chosen); equipment code never
    // writes to anything else. Every expected value below comes from the tables.
    const progress = progressAfter(startStats.level, startStats.experience, xpEarned);
    const passive = (id: 'tough-hide' | 'lung-capacity', key: string) => {
      const level = state.player.skills.find((s) => s.id === id)?.level ?? 0;
      return level === 0 ? 0 : (SKILL_DEFS[id].levels[level - 1]!.effects[key] ?? 0);
    };
    const lung = passive('lung-capacity', 'maxOxygen');
    expect({ ...state.player.stats, hp: 0, oxygen: 0 }, `${seed} stats`).toEqual({
      ...startStats,
      hp: 0,
      oxygen: 0,
      level: progress.level,
      experience: progress.experience,
      maxHp: startStats.maxHp + progress.maxHpBonus,
      attack: startStats.attack + progress.attackBonus,
      defense: startStats.defense + passive('tough-hide', 'defense'),
      maxOxygen: startStats.maxOxygen + lung,
    });
    expect(state.player.stats.oxygen, `${seed} oxygen`).toBe(startStats.oxygen + lung - (state.turn - 1));
  });
});

describe('the regression script really fought', () => {
  it('checked damage in many attacks across the seeds (so the loop above is not vacuous)', () => {
    expect(attacksChecked).toBeGreaterThan(20);
  });
});
