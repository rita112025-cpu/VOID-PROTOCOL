import {
  DIFFICULTY_DEFS,
  DIFFICULTY_IDS,
  PERK_DEFS,
  PERK_IDS,
  STANDARD_SETUP,
  UNLOCK_RULES,
  type DifficultyId,
  type PerkId,
  type RunSetup,
  type UnlockId,
} from '../data/runSetup';
import { SKILL_DEFS } from '../data/skills';
import { BASE_PLAYER_STATS } from '../entities/Player';
import type { ProgressLoad } from '../systems/ProgressStore';
import type { RunInfo } from '../systems/SaveSystem';

export interface SetupOption<Id> {
  id: Id;
  name: string;
  /** What choosing it changes, price included. */
  effect: string;
  /** How to unlock it, or null when it can be chosen. */
  locked: string | null;
}

/** What the player has unlocked; nothing when the records cannot be read. */
export function unlockedOf(progress: ProgressLoad): readonly UnlockId[] {
  return progress.kind === 'ok' ? progress.unlocked : [];
}

export function unlockCondition(id: UnlockId): string {
  const rule = UNLOCK_RULES[id];
  switch (rule.kind) {
    case 'win':
      return `${DIFFICULTY_DEFS[rule.difficulty].name}難度通關 1 次`;
    case 'level':
      return `任一局達到 ${rule.level} 級`;
    case 'boss':
      return '擊敗 Boss 1 次';
    case 'runs':
      return `完成 ${rule.count} 局，勝敗不限`;
  }
}

export function unlockName(id: UnlockId): string {
  return id === 'hard' || id === 'extreme' ? `${DIFFICULTY_DEFS[id].name}難度` : PERK_DEFS[id].name;
}

function lockOf(id: UnlockId, unlocked: readonly UnlockId[]): string | null {
  return unlocked.includes(id) ? null : unlockCondition(id);
}

export function difficultyOptions(unlocked: readonly UnlockId[]): SetupOption<DifficultyId>[] {
  return DIFFICULTY_IDS.map((id) => {
    const { name, enemyHpMultiplier, startingOxygen } = DIFFICULTY_DEFS[id];
    const enemies = enemyHpMultiplier === 1 ? '敵人 HP 不變' : `敵人 HP ×${enemyHpMultiplier}`;
    return { id, name, effect: `${enemies}，起始氧氣 ${startingOxygen}`, locked: id === 'standard' ? null : lockOf(id, unlocked) };
  });
}

export function perkOptions(unlocked: readonly UnlockId[]): SetupOption<PerkId | null>[] {
  return [
    { id: null, name: '不帶能力', effect: `起始能源 ${BASE_PLAYER_STATS.energy}`, locked: null },
    ...PERK_IDS.map((id) => {
      const { name, skill, startingEnergy } = PERK_DEFS[id];
      return {
        id,
        name,
        effect: `已學會 ${SKILL_DEFS[skill].name} 1 級，但起始能源只有 ${startingEnergy}（一般 ${BASE_PLAYER_STATS.energy}）`,
        locked: lockOf(id, unlocked),
      };
    }),
  ];
}

export function isSetupUnlocked({ difficulty, perk }: Readonly<RunSetup>, unlocked: readonly UnlockId[]): boolean {
  return (difficulty === 'standard' || unlocked.includes(difficulty)) && (perk === null || unlocked.includes(perk));
}

/** The setup of a run; one started before setups existed was a standard run. */
export function setupOf(run: RunInfo | undefined): Readonly<RunSetup> {
  return run?.setup ?? STANDARD_SETUP;
}

/** For example `標準` or `困難・脈衝專長`. */
export function setupLabel({ difficulty, perk }: Readonly<RunSetup>): string {
  const { name } = DIFFICULTY_DEFS[difficulty];
  return perk === null ? name : `${name}・${PERK_DEFS[perk].name}`;
}

/** Why everything is locked although some of it may have been unlocked, or null. */
export function unlocksProblem(progress: ProgressLoad): string | null {
  switch (progress.kind) {
    case 'corrupt':
      return '遊戲紀錄已損壞，讀不出已解鎖的項目，目前只能用標準難度、不帶能力開局。';
    case 'too-new':
      return '遊戲紀錄來自較新的遊戲版本，讀不出已解鎖的項目。請重新整理頁面。';
    case 'unavailable':
      return '瀏覽器拒絕存取本機儲存空間，讀不出已解鎖的項目，目前只能用標準難度、不帶能力開局。';
    case 'empty':
    case 'ok':
      return null;
  }
}
