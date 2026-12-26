import type { GameState } from '../core/GameState';
import { STANDARD_SETUP, type RunSetup } from '../data/runSetup';
import type { RunRecord } from '../systems/ProgressSchema';
import type { ProgressFailure, ProgressStore, RecordResult } from '../systems/ProgressStore';
import type { RunInfo } from '../systems/SaveSystem';

/** The record of a finished run, or null while it is still being played. */
export function runRecord(state: GameState, id: string, endedAt: number, setup: Readonly<RunSetup> = STANDARD_SETUP): RunRecord | null {
  if (state.status === 'playing') return null;
  const { stats, equipment, skills } = state.player;
  return {
    id,
    endedAt,
    seed: state.seed,
    difficulty: setup.difficulty,
    perk: setup.perk,
    result: state.status,
    lostReason: state.status === 'lost' ? state.lostReason : null,
    turns: state.turn,
    level: stats.level,
    bossDefeated: state.bossEncounter === 'defeated',
    weapon: equipment.weapon,
    armor: equipment.armor,
    chip: equipment.chip,
    skills: skills.map((skill) => ({ id: skill.id, level: skill.level })),
  };
}

/** Records the run once it has ended. Null when there is nothing to record: still playing, or a run without an id. */
export function recordFinishedRun(store: ProgressStore, state: GameState, run: RunInfo | undefined, endedAt: number): RecordResult | null {
  if (run === undefined) return null;
  const record = runRecord(state, run.id, endedAt, run.setup);
  return record === null ? null : store.record(record);
}

export function describeRecordFailure(failure: ProgressFailure): string {
  const cause = failure.error === 'too-new' ? '紀錄來自較新的遊戲版本，請重新整理頁面' : failure.detail;
  return `這一局沒有記錄成功（${cause}）。`;
}
