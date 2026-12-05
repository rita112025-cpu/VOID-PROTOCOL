import { nearestTarget } from '../combat/targeting';
import type { GameAction } from '../core/GameEngine';
import type { GameState } from '../core/GameState';
import { SKILL_DEFS, type SkillId } from '../data/skills';
import { refusalOf } from './trial';

const EFFECT_TEXT: Readonly<Record<string, (n: number) => string>> = {
  multiplier: (n) => `傷害 ×${n}`,
  range: (n) => `範圍 ${n}`,
  heal: (n) => `HP +${n}`,
  defense: (n) => `防禦合計 +${n}`,
  maxOxygen: (n) => `最大氧氣合計 +${n}`,
};

/** What a skill level does, in a few words, straight from the skill table. */
export function describeLevel(skill: SkillId, level: number): string {
  const def = SKILL_DEFS[skill].levels[level - 1];
  if (!def) return '';
  const parts = Object.entries(def.effects).map(([key, value]) => EFFECT_TEXT[key]?.(value) ?? `${key} ${value}`);
  if (def.energy > 0) parts.push(`能源 ${def.energy}`);
  return parts.join('，');
}

export interface SkillRow {
  skill: SkillId;
  name: string;
  level: number;
  passive: boolean;
  description: string;
  /** The action the skill button sends (Power Strike aims at the nearest enemy in reach), or null for passives. */
  action: GameAction | null;
  blockedReason: string | null;
}

export function skillRows(state: GameState): SkillRow[] {
  return state.player.skills.map(({ id, level }) => {
    const def = SKILL_DEFS[id];
    const passive = def.kind === 'passive';
    let action: GameAction | null = null;
    if (!passive) {
      const target = id === 'power-strike' ? nearestTarget(state) : null;
      action = target === null ? { type: 'useSkill', skill: id } : { type: 'useSkill', skill: id, targetId: target };
    }
    return {
      skill: id,
      name: def.name,
      level,
      passive,
      description: describeLevel(id, level),
      action,
      blockedReason: action === null ? null : refusalOf(state, action),
    };
  });
}

export interface OfferOption {
  skill: SkillId;
  title: string;
  description: string;
}

/** The choices of a pending level-up offer: learn a new skill or raise a learned one. */
export function offerOptions(state: GameState): OfferOption[] {
  const offer = state.player.skillOffer ?? [];
  return offer.map((skill) => {
    const current = state.player.skills.find((s) => s.id === skill)?.level ?? 0;
    const name = SKILL_DEFS[skill].name;
    return {
      skill,
      title: current === 0 ? `學會 ${name}` : `${name} 升到 Lv ${current + 1}`,
      description: describeLevel(skill, current + 1),
    };
  });
}
