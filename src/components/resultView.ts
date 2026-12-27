import type { GameState } from '../core/GameState';
import type { RunSetup } from '../data/runSetup';
import { SKILL_DEFS } from '../data/skills';
import { ARMOR_DEFS, CHIP_DEFS, WEAPON_DEFS } from '../data/weapons';
import type { RunRecord } from '../systems/ProgressSchema';
import type { RecordResult } from '../systems/ProgressStore';
import type { RunInfo } from '../systems/SaveSystem';
import { defeatTitle, winSummary } from './playerView';
import { describeRecordFailure } from './runResult';
import { setupLabel } from './setupView';

export interface ResultView {
  won: boolean;
  title: string;
  /** Label and value, in the order shown. */
  rows: ReadonlyArray<readonly [string, string]>;
}

const NONE = '無';

/** What the end-of-run dialog says about a finished run, or null while it is still being played. `setup` is null when it is not known. */
export function resultView(state: GameState, setup: Readonly<RunSetup> | null = null): ResultView | null {
  if (state.status === 'playing') return null;
  const { turn, seed, level } = winSummary(state);
  const { equipment, skills } = state.player;
  const won = state.status === 'won';
  return {
    won,
    title: won ? '成功脫離太空站' : defeatTitle(state.lostReason),
    rows: [
      ...(setup === null ? [] : [['難度', setupLabel(setup)] as const]),
      ['回合', String(turn)],
      ['等級', `Lv ${level}`],
      ['武器', equipment.weapon === null ? NONE : WEAPON_DEFS[equipment.weapon].name],
      ['防具', equipment.armor === null ? NONE : ARMOR_DEFS[equipment.armor].name],
      ['晶片', equipment.chip === null ? NONE : CHIP_DEFS[equipment.chip].name],
      ['技能', skills.length === 0 ? NONE : skills.map((skill) => `${SKILL_DEFS[skill.id].name} Lv ${skill.level}`).join('、')],
      ['Seed', seed],
    ],
  };
}

/**
 * True when this win is on record and took fewer turns than every other
 * recorded win on the same difficulty (so a first win counts and a tie does not). Compares by run id,
 * so asking again after the run was recorded gives the same answer.
 */
export function isFewestTurnsWin(runs: readonly RunRecord[], runId: string, state: GameState): boolean {
  if (state.status !== 'won') return false;
  const own = runs.find((run) => run.id === runId);
  if (own === undefined || own.result !== 'won' || own.turns !== state.turn) return false;
  return runs.every((run) => run.id === runId || run.difficulty !== own.difficulty || run.result !== 'won' || run.turns > own.turns);
}

/** Tells the player that older records were unreadable and set aside when this run was recorded, or null. */
export function recordBackupNotice(result: RecordResult | null): string | null {
  if (result === null || !result.ok || result.backupKey === null) return null;
  return `舊的遊戲紀錄已損壞，已備份至 ${result.backupKey}，紀錄從這一局重新開始。`;
}

/** Why this finished run is missing from the records, or null when it is not. */
export function missingRecordNotice(run: RunInfo | undefined, result: RecordResult | null): string | null {
  if (run === undefined) return '這一局的開局資料和目前版本不同，不列入紀錄。';
  return result === null || result.ok ? null : describeRecordFailure(result);
}
