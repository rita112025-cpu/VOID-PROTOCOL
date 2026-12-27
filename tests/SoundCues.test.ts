import { describe, expect, it } from 'vitest';
import { cuesBetween, MAX_SOUNDS, type SoundCue } from '../src/audio/soundCues';
import { applyAction, startRun } from '../src/core/GameEngine';
import type { GameState } from '../src/core/GameState';
import { createEnemy, type Enemy } from '../src/entities/Enemy';
import { withPlayer } from './helpers/loadout';
import { decide } from './sim/bots';

const run = startRun('sound');
const robot = (patch: Partial<Enemy> = {}): Enemy => ({ ...createEnemy('robot', 50, { x: 10, y: 10 }), ...patch });
const withEnemies = (...enemies: Enemy[]): GameState => ({ ...run, enemies });
const fight = (patch: Partial<NonNullable<GameState['boss']>>): GameState => ({ ...run, boss: { ...run.boss!, dormant: false, ...patch } });
const oxygen = (value: number): GameState => withPlayer(run, { stats: { oxygen: value, maxOxygen: 100 } });

function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    Object.values(value).forEach(deepFreeze);
  }
  return value;
}

describe('cuesBetween', () => {
  it('is silent when nothing audible happened', () => {
    const { x, y } = run.player.position;
    expect(cuesBetween(run, run)).toEqual([]);
    expect(cuesBetween(run, { ...run, log: [], turn: run.turn + 1 })).toEqual([]);
    expect(cuesBetween(run, withPlayer(run, { position: { x: x + 1, y } }))).toEqual([]);
  });

  it('is silent across floors and runs', () => {
    const hurt = withPlayer(run, { stats: { hp: 1, level: 5 } });
    expect(cuesBetween(run, hurt)).not.toEqual([]);
    expect(cuesBetween(run, { ...hurt, floor: 2 })).toEqual([]);
    expect(cuesBetween(run, { ...hurt, seed: 'other' })).toEqual([]);
  });

  it('attack: an enemy lost HP; kill: it fell', () => {
    expect(cuesBetween(withEnemies(robot({ hp: 9 })), withEnemies(robot({ hp: 4 })))).toEqual(['attack']);
    expect(cuesBetween(withEnemies(robot({ hp: 9 })), withEnemies())).toEqual(['kill', 'attack']);
  });

  it('hurt: the player lost HP; healing is silent', () => {
    const hurt = withPlayer(run, { stats: { hp: 5 } });
    expect(cuesBetween(run, hurt)).toEqual(['hurt']);
    expect(cuesBetween(hurt, run)).toEqual([]);
  });

  it('level up', () => {
    expect(cuesBetween(run, withPlayer(run, { stats: { level: 2 } }))).toEqual(['levelUp']);
  });

  it('boss lock: only when it is new', () => {
    const locked = fight({ telegraph: [{ x: 5, y: 5 }] });
    expect(cuesBetween(fight({ telegraph: null }), locked)).toEqual(['bossLock']);
    expect(cuesBetween(locked, { ...locked, turn: locked.turn + 1 })).toEqual([]);
    expect(cuesBetween(locked, fight({ telegraph: null }))).toEqual([]);
  });

  it('countdown: once per change, then the blast instead of a new count', () => {
    const at = (overloadTimer: number) => fight({ phase: 3, telegraph: null, overloadTimer });
    expect(cuesBetween(fight({ phase: 2, telegraph: null }), at(4))).toEqual(['countdown4']);
    expect(cuesBetween(at(4), at(3))).toEqual(['countdown3']);
    expect(cuesBetween(at(3), at(2))).toEqual(['countdown2']);
    expect(cuesBetween(at(2), at(1))).toEqual(['countdown1']);
    expect(cuesBetween(at(1), at(4))).toEqual(['blast']);
    expect(cuesBetween(at(3), { ...at(3), turn: 99 })).toEqual([]);
  });

  it('oxygen: on becoming low and on running out, not while it stays there or recovers', () => {
    expect(cuesBetween(oxygen(26), oxygen(25))).toEqual(['oxygenLow']);
    expect(cuesBetween(oxygen(25), oxygen(24))).toEqual([]);
    expect(cuesBetween(oxygen(1), oxygen(0))).toEqual(['suffocating']);
    expect(cuesBetween(oxygen(30), oxygen(0))).toEqual(['suffocating']);
    expect(cuesBetween(oxygen(0), oxygen(10))).toEqual([]);
    expect(cuesBetween(oxygen(10), oxygen(90))).toEqual([]);
  });

  it('the end of the run is all that is heard, and only once', () => {
    const before = withEnemies(robot());
    const won: GameState = { ...before, enemies: [], status: 'won' };
    expect(cuesBetween(before, won)).toEqual(['won']);
    expect(cuesBetween(before, { ...withPlayer(before, { stats: { hp: 0 } }), status: 'lost' })).toEqual(['lost']);
    expect(cuesBetween(won, { ...won, log: [] })).toEqual([]);
  });

  it('keeps the most important when too much happens at once', () => {
    const before = { ...oxygen(26), enemies: [robot()] };
    const after: GameState = { ...withPlayer(before, { stats: { oxygen: 25, hp: 3, level: 2 } }), enemies: [] };
    expect(cuesBetween(before, after)).toEqual(['kill', 'levelUp', 'hurt']);
    const quieter: GameState = { ...withPlayer(before, { stats: { oxygen: 25, hp: 3 } }), enemies: [robot({ hp: 1 })] };
    expect(cuesBetween(before, quieter)).toEqual(['hurt', 'oxygenLow', 'attack']);
  });
});

describe('a whole run', () => {
  it('never changes a state and ends with its result', () => {
    const heard = new Set<SoundCue>();
    for (const seed of ['1', '2', '4', '5', '6']) {
      let state = deepFreeze(startRun(seed));
      let last: SoundCue[] = [];
      for (let i = 0; i < 1000 && state.status === 'playing'; i++) {
        const next = deepFreeze(applyAction(state, decide(state, 'looter')));
        last = cuesBetween(state, next);
        expect(last.length).toBeLessThanOrEqual(MAX_SOUNDS);
        for (const cue of last) heard.add(cue);
        state = next;
      }
      expect(last).toEqual([state.status]);
    }
    for (const cue of ['attack', 'hurt', 'kill', 'levelUp', 'bossLock', 'won', 'lost'] as const) expect(heard).toContain(cue);
  });
});
