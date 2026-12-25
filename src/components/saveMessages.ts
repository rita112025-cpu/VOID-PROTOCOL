import type { BackupReason, LoadResult } from '../systems/SaveSystem';
import { resumable } from './resume';

/**
 * Player-facing wording for save problems. Pure functions so the wording
 * rules can be unit-tested without a DOM.
 */

export interface LoadProblem {
  /** Short headline the player sees. */
  title: string;
  /** Plain-language explanation, never the raw exception. */
  body: string;
  /** Kept for diagnostics, shown only inside a collapsed section. */
  details: { code: string; detail: string };
}

/**
 * Only unambiguous local-path shapes, so ordinary text such as "and/or" or "1/2"
 * is never touched: file:// URLs, Windows drive paths (C:\ or C:/), UNC shares
 * (\\server\share), and POSIX home/root directories. Web URLs are left as-is.
 */
const ABSOLUTE_PATH =
  /file:\/\/\/?[^\s'"()]*|(?<![A-Za-z])[A-Za-z]:[\\/][^\s'"()]*|\\\\[^\s\\'"()]+\\[^\s'"()]*|(?<![\w.~])\/(?:Users|home|root)\/[^\s'"()]*/g;

export function redactPaths(text: string): string {
  return text.replace(ABSOLUTE_PATH, '<path>');
}

export function describeLoadProblem(label: string, result: LoadResult): LoadProblem | null {
  if (result.kind === 'corrupt') {
    const cause =
      result.code === 'version-too-new'
        ? '這份存檔來自較新的遊戲版本，目前版本無法讀取。'
        : '存檔資料可能已損壞，或與目前遊戲版本不相容。';
    return {
      title: `${label}無法讀取`,
      body: `${cause}原始資料保留未動，下次存檔前會先備份。`,
      details: { code: result.code, detail: redactPaths(result.reason) },
    };
  }
  if (result.kind === 'unavailable') {
    return {
      title: `${label}無法存取`,
      body: '瀏覽器拒絕存取本機儲存空間（例如封鎖網站資料），遊戲進度可能無法保存。',
      details: { code: 'storage-unavailable', detail: redactPaths(result.reason) },
    };
  }
  return null;
}

/** A line for a save that was written by an older version, or null when it is current or unusable. */
export function migrationNotice(result: LoadResult): string | null {
  if (result.kind !== 'ok' || result.migratedFrom === null) return null;
  return `此存檔由舊版（v${result.migratedFrom}）升級，第一次存檔前會先備份原始資料。`;
}

/** Tells the player why, and where, the slot's previous contents were backed up. */
export function backupNotice(label: string, key: string, reason: BackupReason): string {
  return reason === 'migrated'
    ? `舊版${label}已升級，原始資料已備份至 ${key}。`
    : `舊的${label}已損壞，已備份至 ${key}。`;
}

export interface ConfirmPrompt {
  title: string;
  message: string;
}

/**
 * Confirmation to show before loading the manual save, or null when there is
 * no auto save that could later be replaced.
 */
export function manualLoadPrompt(auto: LoadResult): ConfirmPrompt | null {
  const after = '讀取後，當你開始新的遊戲操作時，自動存檔將更新為這次讀取的進度。';
  if (auto.kind === 'ok') {
    const { seed, turn } = auto.state;
    return { title: '讀取手動存檔？', message: `目前自動存檔：Seed ${seed}・第 ${turn} 回合。${after}` };
  }
  if (auto.kind === 'corrupt') {
    return {
      title: '讀取手動存檔？',
      message: `目前的自動存檔無法讀取。${after}舊的自動存檔會先備份再被取代。`,
    };
  }
  return null;
}

/** Confirmation to show before a new game, or null when there is no auto save to continue from. */
export function newGamePrompt(auto: LoadResult): ConfirmPrompt | null {
  const state = resumable(auto);
  if (state === null) return null;
  return {
    title: '開始新遊戲？',
    message: `目前自動存檔：Seed ${state.seed}・第 ${state.turn} 回合。開始新遊戲後，第一次操作就會取代這份自動存檔，無法復原。手動存檔不受影響。`,
  };
}
