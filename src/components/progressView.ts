import type { LostReason } from '../core/GameState';
import { DIFFICULTY_DEFS, DIFFICULTY_IDS, type DifficultyId, type RunSetup } from '../data/runSetup';
import type { RunRecord } from '../systems/ProgressSchema';
import type { ClearResult, ProgressLoad } from '../systems/ProgressStore';
import { defeatTitle } from './playerView';
import { redactPaths, type ConfirmPrompt } from './saveMessages';

export interface ProgressStats {
  total: number;
  wins: number;
  /** Percent with at most one decimal, so one win in 500 runs does not read as 0. */
  winRate: number;
  lostBy: Record<LostReason, number>;
  /** Per difficulty, since they are not comparable; one without a win is absent. */
  fewestTurns: Partial<Record<DifficultyId, number>>;
  highestLevel: number;
  bossDefeated: number;
}

/** Computed from the runs every time, never stored; null when there is nothing to count. */
export function progressStats(runs: readonly RunRecord[]): ProgressStats | null {
  if (runs.length === 0) return null;
  const wins = runs.filter((run) => run.result === 'won');
  const lostBy: Record<LostReason, number> = { enemy: 0, suffocation: 0, event: 0 };
  for (const run of runs) if (run.lostReason !== null) lostBy[run.lostReason]++;
  const fewestTurns: ProgressStats['fewestTurns'] = {};
  for (const { difficulty, turns } of wins) fewestTurns[difficulty] = Math.min(turns, fewestTurns[difficulty] ?? Infinity);
  return {
    total: runs.length,
    wins: wins.length,
    winRate: Number(((wins.length / runs.length) * 100).toFixed(1)),
    lostBy,
    fewestTurns,
    highestLevel: Math.max(...runs.map((run) => run.level)),
    bossDefeated: runs.filter((run) => run.bossDefeated).length,
  };
}

/** Label and value of each statistic, in the order shown. */
export function statRows(stats: ProgressStats): ReadonlyArray<readonly [string, string]> {
  const { enemy, suffocation, event } = stats.lostBy;
  const fewest = DIFFICULTY_IDS.flatMap((id) => {
    const turns = stats.fewestTurns[id];
    return turns === undefined ? [] : [`${DIFFICULTY_DEFS[id].name} ${turns} 回合`];
  });
  return [
    ['總局數', `${stats.total} 局`],
    ['通關', `${stats.wins} 局（${stats.winRate}%）`],
    ['最少回合通關', fewest.length === 0 ? '尚未通關' : fewest.join('・')],
    ['最高等級', `Lv ${stats.highestLevel}`],
    ['擊敗 Boss', `${stats.bossDefeated} 局`],
    ['落敗原因', `被擊倒 ${enemy}・窒息 ${suffocation}・事件 ${event}`],
  ];
}

export interface HistoryRow {
  id: string;
  time: string;
  won: boolean;
  result: string;
  turns: number;
  level: number;
  seed: string;
  setup: RunSetup;
}

/** `YYYY/MM/DD HH:MM` in the player's own time zone. */
export function formatEndedAt(endedAt: number): string {
  const date = new Date(endedAt);
  if (Number.isNaN(date.getTime())) return '時間不明';
  const two = (value: number): string => String(value).padStart(2, '0');
  return `${date.getFullYear()}/${two(date.getMonth() + 1)}/${two(date.getDate())} ${two(date.getHours())}:${two(date.getMinutes())}`;
}

/** Newest first; the stored order is oldest first. */
export function historyRows(runs: readonly RunRecord[]): HistoryRow[] {
  return runs
    .map((run) => ({
      id: run.id,
      time: formatEndedAt(run.endedAt),
      won: run.result === 'won',
      result: run.result === 'won' ? '成功脫離太空站' : defeatTitle(run.lostReason),
      turns: run.turns,
      level: run.level,
      seed: run.seed,
      setup: { difficulty: run.difficulty, perk: run.perk },
    }))
    .reverse();
}

/** Why the records cannot be shown, or null when they can (including when there are none yet). */
export function progressProblem(load: ProgressLoad): string | null {
  switch (load.kind) {
    case 'corrupt':
      return '遊戲紀錄已損壞，無法讀取。遊戲可以照常玩；下一局結束時會先備份原始資料，再重新開始記錄。';
    case 'too-new':
      return '遊戲紀錄來自較新的遊戲版本，目前版本無法讀取，也不會更動它。請重新整理頁面。';
    case 'unavailable':
      return `瀏覽器拒絕存取本機儲存空間，無法讀取遊戲紀錄（${redactPaths(load.reason)}）。`;
    case 'empty':
    case 'ok':
      return null;
  }
}

/** What to confirm before clearing, or null when there is nothing that may be cleared. */
export function clearPrompt(load: ProgressLoad): ConfirmPrompt | null {
  const kept = '自動存檔、手動存檔和設定不受影響。';
  if (load.kind === 'corrupt') {
    return { title: '清除損壞的紀錄？', message: `會重新開始一份空的紀錄。損壞的原始資料會先備份在瀏覽器裡，不會刪除。讀不出來的解鎖也會消失，要重新取得。${kept}` };
  }
  if (load.kind !== 'ok' || load.runs.length === 0) return null;
  return { title: '清除遊戲紀錄？', message: `會清掉全部 ${load.runs.length} 局的統計和歷史，無法復原。已解鎖的難度和能力會保留。${kept}` };
}

export function describeClear(result: ClearResult): string {
  if (result.ok) return result.backupKey === null ? '紀錄已清除。' : `紀錄已重新開始，損壞的原始資料已備份至 ${result.backupKey}。`;
  const cause = result.error === 'too-new' ? '紀錄來自較新的遊戲版本，請重新整理頁面' : redactPaths(result.detail);
  return `沒有清除成功，原本的紀錄沒有更動（${cause}）。`;
}
