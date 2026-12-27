import { describe, expect, it } from 'vitest';
import { newRun } from '../src/App';
import { difficultyOptions, isSetupUnlocked, perkOptions, setupLabel, setupOf, unlockName, unlockedOf, unlocksProblem } from '../src/components/setupView';
import { startRun } from '../src/core/GameEngine';
import { DIFFICULTY_IDS, PERK_IDS, UNLOCK_IDS, type RunSetup } from '../src/data/runSetup';
import { applyRunSetup } from '../src/systems/RunSetup';

const locks = (unlocked: Parameters<typeof difficultyOptions>[0]) =>
  [...difficultyOptions(unlocked), ...perkOptions(unlocked)].map(({ id, locked }) => [id, locked]);

describe('the options', () => {
  // Written out, so a changed number or rule has to be changed here too.
  it('say what each choice does', () => {
    expect([...difficultyOptions([]), ...perkOptions([])].map(({ name, effect }) => [name, effect])).toEqual([
      ['標準', '敵人 HP 不變，起始氧氣 60'],
      ['困難', '敵人 HP ×1.25，起始氧氣 50'],
      ['極限', '敵人 HP ×1.5，起始氧氣 40'],
      ['不帶能力', '起始能源 20'],
      ['維修專長', '已學會 Emergency Repair 1 級，但起始能源只有 10（一般 20）'],
      ['強襲專長', '已學會 Power Strike 1 級，但起始能源只有 10（一般 20）'],
      ['脈衝專長', '已學會 Pulse Wave 1 級，但起始能源只有 15（一般 20）'],
    ]);
  });

  it('a new player has only standard and no perk, and is told how to get the rest', () => {
    expect(locks([])).toEqual([
      ['standard', null],
      ['hard', '標準難度通關 1 次'],
      ['extreme', '困難難度通關 1 次'],
      [null, null],
      ['repair-training', '任一局達到 3 級'],
      ['strike-training', '擊敗 Boss 1 次'],
      ['pulse-training', '完成 3 局，勝敗不限'],
    ]);
  });

  it('each unlock opens exactly its own option', () => {
    for (const id of UNLOCK_IDS) {
      const before = locks([]);
      expect(locks([id]).filter(([, locked], i) => locked !== before[i]![1]), id).toEqual([[id, null]]);
    }
  });

  it('names for a new unlock', () => {
    expect(UNLOCK_IDS.map(unlockName)).toEqual(['困難難度', '極限難度', '維修專長', '強襲專長', '脈衝專長']);
  });
});

describe('isSetupUnlocked', () => {
  it('needs both the difficulty and the perk', () => {
    const hardPulse: RunSetup = { difficulty: 'hard', perk: 'pulse-training' };
    expect(isSetupUnlocked({ difficulty: 'standard', perk: null }, [])).toBe(true);
    expect(isSetupUnlocked(hardPulse, [])).toBe(false);
    expect(isSetupUnlocked(hardPulse, ['hard'])).toBe(false);
    expect(isSetupUnlocked(hardPulse, ['pulse-training'])).toBe(false);
    expect(isSetupUnlocked(hardPulse, ['hard', 'pulse-training'])).toBe(true);
  });
});

describe('records that cannot be read', () => {
  it.each([
    [{ kind: 'corrupt', reason: 'x' }, '已損壞'],
    [{ kind: 'too-new', version: 9 }, '重新整理'],
    [{ kind: 'unavailable', reason: 'x' }, '拒絕'],
  ] as const)('%j: nothing is unlocked, and it says why', (progress, part) => {
    expect(unlockedOf(progress)).toEqual([]);
    expect(unlocksProblem(progress)).toContain(part);
  });

  it('readable records need no explanation', () => {
    expect(unlocksProblem({ kind: 'empty' })).toBeNull();
    expect(unlocksProblem({ kind: 'ok', runs: [], unlocked: ['hard'] })).toBeNull();
    expect(unlockedOf({ kind: 'ok', runs: [], unlocked: ['hard'] })).toEqual(['hard']);
  });
});

describe('the setup of a run', () => {
  it('is standard for a run from before setups existed', () => {
    expect(setupOf({ id: 'a' })).toEqual({ difficulty: 'standard', perk: null });
    expect(setupOf(undefined)).toEqual({ difficulty: 'standard', perk: null });
    expect(setupOf({ id: 'a', setup: { difficulty: 'extreme', perk: null } })).toEqual({ difficulty: 'extreme', perk: null });
  });

  it('has a short label', () => {
    expect(setupLabel({ difficulty: 'standard', perk: null })).toBe('標準');
    expect(setupLabel({ difficulty: 'hard', perk: 'pulse-training' })).toBe('困難・脈衝專長');
  });
});

describe('newRun', () => {
  it('applies every setup to the run and keeps it for the saves', () => {
    for (const difficulty of DIFFICULTY_IDS) {
      for (const perk of [null, ...PERK_IDS]) {
        const setup = { difficulty, perk };
        expect(newRun('9', setup, 'id-1')).toEqual({ state: applyRunSetup(startRun('9'), setup), run: { id: 'id-1', setup } });
      }
    }
  });

  it('applies the setup with a random seed too', () => {
    const started = newRun(null, { difficulty: 'extreme', perk: 'strike-training' }, 'id-1')!;
    expect(started.state.player.stats).toMatchObject({ oxygen: 40, energy: 10 });
    expect(started.state).toEqual(applyRunSetup(startRun(started.state.seed), { difficulty: 'extreme', perk: 'strike-training' }));
  });
});
