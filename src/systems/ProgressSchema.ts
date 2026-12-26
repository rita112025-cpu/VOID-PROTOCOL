import { LOST_REASONS, type LostReason } from '../core/GameState';
import { UNLOCK_IDS, type DifficultyId, type PerkId, type UnlockId } from '../data/runSetup';
import { isSkillId } from '../data/skills';
import { ARMOR_IDS, CHIP_IDS, WEAPON_IDS, type ArmorId, type ChipId, type WeaponId } from '../data/weapons';
import type { LearnedSkill } from '../entities/Player';
import { isDifficultyId, isPerkOrNull } from './RunSetup';
import { PLAYER_LIMITS } from './SaveSchema';
import { newUnlocks } from './unlocks';

/** The result of one finished run (docs/PHASE5_PLAN.md 2.2 and 4.4). */
export interface RunRecord {
  /** Identifies the run, so recording it again never counts it twice. */
  id: string;
  /** When the run ended (ms), passed in from outside. */
  endedAt: number;
  seed: string;
  difficulty: DifficultyId;
  perk: PerkId | null;
  result: 'won' | 'lost';
  /** Set exactly when `result` is 'lost'. */
  lostReason: LostReason | null;
  turns: number;
  level: number;
  bossDefeated: boolean;
  weapon: WeaponId | null;
  armor: ArmorId | null;
  chip: ChipId | null;
  skills: LearnedSkill[];
}

export interface ProgressEnvelope {
  version: typeof PROGRESS_VERSION;
  savedAt: number;
  /** In the order they ended, oldest first. */
  runs: RunRecord[];
  /** Stored rather than derived: it only grows, even when old runs are dropped or cleared. */
  unlocked: UnlockId[];
}

/**
 * Version of the cross-run record; independent of the in-run SAVE_VERSION.
 * 1: runs only. 2: difficulty and perk per run, and the unlocked list.
 */
export const PROGRESS_VERSION = 2;

/** Only this many runs are kept; the oldest ones go first. */
export const MAX_RUNS = 500;

type Obj = Record<string, unknown>;

function isObj(value: unknown): value is Obj {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isInt(value: unknown, min: number, max = Number.MAX_SAFE_INTEGER): boolean {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
}

function isTime(value: unknown): boolean {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function isIdOrNull(list: readonly string[], value: unknown): boolean {
  return value === null || (typeof value === 'string' && list.includes(value));
}

function validateSkills(skills: unknown): string | null {
  if (!Array.isArray(skills)) return 'run.skills is not a list';
  const seen = new Set<unknown>();
  const { min, max } = PLAYER_LIMITS.skillLevel;
  for (const skill of skills as unknown[]) {
    if (!isObj(skill) || !isSkillId(skill.id) || !isInt(skill.level, min, max)) return 'run.skills has an invalid entry';
    if (seen.has(skill.id)) return 'run.skills repeats a skill';
    seen.add(skill.id);
  }
  return null;
}

/** The first problem found in one run record, or null when it is usable. */
export function validateRun(run: unknown): string | null {
  if (!isObj(run)) return 'run is not an object';
  if (typeof run.id !== 'string' || run.id === '') return 'run.id is invalid';
  if (!isTime(run.endedAt)) return 'run.endedAt is invalid';
  if (typeof run.seed !== 'string') return 'run.seed is invalid';
  if (!isDifficultyId(run.difficulty)) return 'run.difficulty is invalid';
  if (!isPerkOrNull(run.perk)) return 'run.perk is invalid';
  if (run.result === 'won') {
    if (run.lostReason !== null) return 'a won run has a lostReason';
  } else if (run.result === 'lost') {
    if (!(LOST_REASONS as readonly unknown[]).includes(run.lostReason)) return 'a lost run has no valid lostReason';
  } else {
    return 'run.result is invalid';
  }
  if (!isInt(run.turns, 1)) return 'run.turns is invalid';
  if (!isInt(run.level, PLAYER_LIMITS.level.min, PLAYER_LIMITS.level.max)) return 'run.level is invalid';
  if (typeof run.bossDefeated !== 'boolean') return 'run.bossDefeated is invalid';
  if (!isIdOrNull(WEAPON_IDS, run.weapon)) return 'run.weapon is invalid';
  if (!isIdOrNull(ARMOR_IDS, run.armor)) return 'run.armor is invalid';
  if (!isIdOrNull(CHIP_IDS, run.chip)) return 'run.chip is invalid';
  return validateSkills(run.skills);
}

/** The first problem found in a run list, or null when all of it is usable. */
function validateRuns(runs: unknown): string | null {
  if (!Array.isArray(runs)) return 'runs is not a list';
  if (runs.length > MAX_RUNS) return 'runs has too many entries';
  const ids = new Set<string>();
  for (const run of runs as unknown[]) {
    const problem = validateRun(run);
    if (problem !== null) return problem;
    const { id } = run as RunRecord;
    if (ids.has(id)) return 'runs repeats an id';
    ids.add(id);
  }
  return null;
}

function validateUnlocked(unlocked: unknown): string | null {
  if (!Array.isArray(unlocked)) return 'unlocked is not a list';
  if (unlocked.some((id) => !(UNLOCK_IDS as readonly unknown[]).includes(id))) return 'unlocked has an unknown id';
  return new Set(unlocked).size === unlocked.length ? null : 'unlocked repeats an id';
}

/** Version 1 runs were all played on the standard difficulty, before perks existed. */
function upgradeV1Runs(runs: unknown): unknown {
  if (!Array.isArray(runs)) return runs;
  return runs.map((run: unknown) => (isObj(run) ? { ...run, difficulty: 'standard', perk: null } : run));
}

export type ParsedProgress =
  | { kind: 'ok'; runs: RunRecord[]; unlocked: UnlockId[] }
  | { kind: 'corrupt'; reason: string }
  /** Written by a newer version of the game: never to be overwritten. */
  | { kind: 'too-new'; version: number };

/** Reads a stored record. One bad run makes the whole record corrupt, as with the in-run saves. */
export function parseProgress(raw: string): ParsedProgress {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch (error) {
    return { kind: 'corrupt', reason: `not valid JSON (${error instanceof Error ? error.message : String(error)})` };
  }
  if (!isObj(data)) return { kind: 'corrupt', reason: 'record is not an object' };
  const { version } = data;
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) {
    return { kind: 'corrupt', reason: 'record version is invalid' };
  }
  if (version > PROGRESS_VERSION) return { kind: 'too-new', version };
  if (!isTime(data.savedAt)) return { kind: 'corrupt', reason: 'savedAt is invalid' };
  const runs = version === 1 ? upgradeV1Runs(data.runs) : data.runs;
  const problem = validateRuns(runs) ?? (version === 1 ? null : validateUnlocked(data.unlocked));
  if (problem !== null) return { kind: 'corrupt', reason: problem };
  const valid = runs as RunRecord[];
  // Runs finished before unlocks existed still earn them.
  return { kind: 'ok', runs: valid, unlocked: version === 1 ? newUnlocks(valid, []) : (data.unlocked as UnlockId[]) };
}
