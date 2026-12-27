import { describe, expect, it } from 'vitest';
import { applyAction, startRun } from '../src/core/GameEngine';
import type { GameState } from '../src/core/GameState';
import { createEnemy, type Enemy } from '../src/entities/Enemy';
import { EFFECT_MS, NUMBER_MS, effectsBetween, flashAllowed, frameAt, hasFlash, type MapEffects } from '../src/rendering/animation';
import { bossOverlay } from '../src/rendering/bossOverlays';
import { drawGame } from '../src/rendering/MapRenderer';
import { withPlayer } from './helpers/loadout';
import { decide } from './sim/bots';

const run = startRun('animation');
const robot = (patch: Partial<Enemy> = {}): Enemy => ({ ...createEnemy('robot', 50, { x: 10, y: 10 }), ...patch });
const withEnemies = (...enemies: Enemy[]): GameState => ({ ...run, enemies });
const NOTHING: MapEffects = { slides: [], hits: [], lock: false, blast: [] };

function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    Object.values(value).forEach(deepFreeze);
  }
  return value;
}

/** Everything done to the canvas, in order: calls with their arguments, and property writes. */
function drawingOf(state: GameState, frame?: Parameters<typeof drawGame>[2]): string[] {
  const steps: string[] = [];
  const ctx = new Proxy({} as Record<string, unknown>, {
    get: (_, key) => (...args: unknown[]) => void steps.push(`${String(key)}(${JSON.stringify(args)})`),
    set: (_, key, value) => (steps.push(`${String(key)}=${String(value)}`), true),
  });
  drawGame(ctx as unknown as CanvasRenderingContext2D, state, frame);
  return steps;
}

const boss = run.enemies.find((enemy) => enemy.kind === 'overseer')!;
const fight = (patch: Partial<NonNullable<GameState['boss']>>): GameState => ({ ...run, boss: { ...run.boss!, dormant: false, ...patch } });

describe('effectsBetween', () => {
  it('nothing for the same state, or one that differs only in its log', () => {
    expect(effectsBetween(run, run)).toBeNull();
    expect(effectsBetween(run, { ...run, log: [] })).toBeNull();
  });

  it('nothing across floors or runs, however different the maps are', () => {
    const moved = withPlayer(run, { position: { x: 1, y: 1 }, stats: { hp: 1 } });
    expect(effectsBetween(run, moved)).not.toBeNull();
    expect(effectsBetween(run, { ...moved, floor: 2 })).toBeNull();
    expect(effectsBetween(run, { ...moved, seed: 'other' })).toBeNull();
  });

  it('the player slides from the old tile to the new one', () => {
    const { x, y } = run.player.position;
    expect(effectsBetween(run, withPlayer(run, { position: { x: x + 1, y } }))).toEqual({
      ...NOTHING,
      slides: [{ figure: 'player', from: { x, y }, to: { x: x + 1, y } }],
    });
  });

  it('an enemy that moves and is hurt does both, at its new tile', () => {
    expect(effectsBetween(withEnemies(robot({ hp: 12 })), withEnemies(robot({ hp: 7, position: { x: 12, y: 10 } })))).toEqual({
      ...NOTHING,
      slides: [{ figure: 50, from: { x: 10, y: 10 }, to: { x: 12, y: 10 } }],
      hits: [{ figure: 50, position: { x: 12, y: 10 }, amount: 5 }],
    });
  });

  it('a defeated enemy shows the HP it had left, where it stood', () => {
    expect(effectsBetween(withEnemies(robot({ hp: 4 })), withEnemies())!.hits).toEqual([{ figure: 50, position: { x: 10, y: 10 }, amount: 4 }]);
  });

  it('the player losing HP is a hit; healing is not', () => {
    const hurt = withPlayer(run, { stats: { hp: 11 } });
    const lost = run.player.stats.hp - 11;
    expect(effectsBetween(run, hurt)!.hits).toEqual([{ figure: 'player', position: run.player.position, amount: lost }]);
    expect(effectsBetween(hurt, run)).toBeNull();
  });

  it('a new enemy appears without sliding', () => {
    expect(effectsBetween(withEnemies(), withEnemies(robot()))).toBeNull();
  });

  it('summons that vanish with the boss were not hit', () => {
    const before: GameState = { ...fight({ phase: 2 }), enemies: [{ ...boss, hp: 3 }, { ...robot(), summoned: true }] };
    const after: GameState = { ...before, enemies: [], boss: null, bossEncounter: 'defeated', floorBossDefeated: true };
    expect(effectsBetween(before, after)!.hits).toEqual([{ figure: boss.id, position: boss.position, amount: 3 }]);
  });

  it('a lock is new when its tiles are, not when the same ones stay locked', () => {
    const free = fight({ telegraph: null });
    const locked = fight({ telegraph: [{ x: 5, y: 5 }, { x: 5, y: 4 }] });
    const elsewhere = fight({ telegraph: [{ x: 6, y: 5 }, { x: 6, y: 4 }] });
    expect(effectsBetween(free, locked)).toEqual({ ...NOTHING, lock: true });
    expect(effectsBetween(locked, elsewhere)!.lock).toBe(true);
    expect(effectsBetween(locked, { ...locked, boss: { ...locked.boss!, telegraph: [...locked.boss!.telegraph!] } })).toBeNull();
    expect(effectsBetween(locked, free)).toBeNull();
  });

  it('a blast covers exactly the warned tiles, and only when the countdown runs out', () => {
    const armed = fight({ phase: 3, telegraph: null, overloadTimer: 1 });
    const { inner, outer } = bossOverlay(armed)!.blast!;
    expect(effectsBetween(armed, fight({ phase: 3, telegraph: null, overloadTimer: 4 }))!.blast).toEqual([...inner, ...outer]);
    expect(effectsBetween(fight({ phase: 3, overloadTimer: 3 }), fight({ phase: 3, overloadTimer: 2 }))).toBeNull();
    expect(effectsBetween(armed, { ...armed, turn: armed.turn + 1 })).toBeNull();
    expect(effectsBetween(fight({ phase: 2 }), fight({ phase: 3, overloadTimer: 4 }))).toBeNull();
  });
});

describe('frameAt', () => {
  const effects: MapEffects = {
    slides: [{ figure: 'player', from: { x: 2, y: 3 }, to: { x: 4, y: 3 } }],
    hits: [{ figure: 50, position: { x: 7, y: 7 }, amount: 5 }],
    lock: true,
    blast: [{ x: 1, y: 1 }],
  };

  it('starts at the old tile, bright, and arrives when the effect time is over', () => {
    const start = frameAt(effects, 0, true)!;
    expect(start.positions.get('player')).toEqual({ x: 2, y: 3 });
    expect([start.flash, start.lockAlpha]).toEqual([1, 0]);
    const half = frameAt(effects, EFFECT_MS / 2, true)!;
    expect(half.positions.get('player')).toEqual({ x: 3.5, y: 3 });
    const arrived = frameAt(effects, EFFECT_MS, true)!;
    expect(arrived.positions.get('player')).toEqual({ x: 4, y: 3 });
    expect([arrived.flash, arrived.lockAlpha]).toEqual([0, 1]);
  });

  it('ends after the short time, or after the numbers when somebody was hurt', () => {
    expect(frameAt(effects, NUMBER_MS - 1, true)).not.toBeNull();
    expect(frameAt(effects, NUMBER_MS, true)).toBeNull();
    expect(frameAt({ ...effects, hits: [] }, EFFECT_MS - 1, true)).not.toBeNull();
    expect(frameAt({ ...effects, hits: [] }, EFFECT_MS, true)).toBeNull();
  });

  it('a time before the start counts as the start', () => {
    expect(frameAt(effects, -5, true)).toEqual(frameAt(effects, 0, true));
  });

  it('without a flash the number is still there', () => {
    const frame = frameAt(effects, 0, false)!;
    expect(frame.flash).toBe(0);
    expect(frame.numbers).toEqual([{ figure: 50, position: { x: 7, y: 7 }, amount: 5, alpha: 1, rise: 0 }]);
  });
});

describe('the flash limit', () => {
  it('allows three in any second', () => {
    expect(flashAllowed([], 5000)).toBe(true);
    expect(flashAllowed([4100, 4500], 5000)).toBe(true);
    expect(flashAllowed([4100, 4500, 4900], 5000)).toBe(false);
    expect(flashAllowed([4000, 4500, 4900], 5000)).toBe(true);
  });

  it('counts hits and blasts, not movement or a lock', () => {
    expect(hasFlash({ ...NOTHING, hits: [{ figure: 1, position: { x: 1, y: 1 }, amount: 1 }] })).toBe(true);
    expect(hasFlash({ ...NOTHING, blast: [{ x: 1, y: 1 }] })).toBe(true);
    expect(hasFlash({ ...NOTHING, slides: [{ figure: 1, from: { x: 1, y: 1 }, to: { x: 2, y: 1 } }], lock: true })).toBe(false);
  });
});

describe('drawing', () => {
  const before = withEnemies(robot({ hp: 9 }));
  const after = withPlayer(withEnemies(robot({ hp: 4, position: { x: 11, y: 10 } })), { stats: { hp: 20 } });

  it('part of the way through shows the numbers, the flash and the figure between two tiles', () => {
    const steps = drawingOf(after, frameAt(effectsBetween(before, after)!, EFFECT_MS / 2, true));
    expect(steps.filter((step) => step.startsWith('fillText(["-'))).toHaveLength(2);
    expect(steps).toContain('fillStyle=rgba(255, 255, 255, 0.500)');
    // The robot letter: 10.75 tiles across instead of 11.
    expect(steps.find((step) => step.startsWith('fillText(["R"'))).toContain(`["R",${10.75 * 20 + 10},`);
  });

  it('once the effects are over, draws exactly what is drawn without them', () => {
    const over = frameAt(effectsBetween(before, after)!, NUMBER_MS, true);
    expect(drawingOf(after, over)).toEqual(drawingOf(after));
  });

  it('fades a new lock in, and draws a standing one at full strength', () => {
    const locked = fight({ telegraph: [{ x: 5, y: 5 }] });
    const alphas = (steps: string[]) => [...new Set(steps.filter((step) => step.startsWith('globalAlpha=')))];
    expect(alphas(drawingOf(locked))).toEqual(['globalAlpha=1']);
    expect(alphas(drawingOf(locked, frameAt(effectsBetween(fight({ telegraph: null }), locked)!, EFFECT_MS / 2, true)))).toEqual(['globalAlpha=0.5', 'globalAlpha=1']);
  });

  it('keeps the damage of the boss off its phase label', () => {
    const before = fight({});
    const hurt: GameState = { ...before, enemies: before.enemies.map((enemy) => (enemy.id === boss.id ? { ...enemy, hp: enemy.hp - 6 } : enemy)) };
    const steps = drawingOf(hurt, frameAt(effectsBetween(before, hurt)!, 0, true));
    const heightOf = (text: string): number => Number(steps.find((step) => step.startsWith(`fillText(["${text}"`))!.split(',')[2]!.replace(/[\])]/g, ''));
    expect(heightOf('第1階段')).toBeLessThan(boss.position.y * 20);
    expect(heightOf('-6')).toBeGreaterThan((boss.position.y + 1) * 20);
  });

  it('paints the blast only while it flashes', () => {
    const armed = fight({ phase: 3, telegraph: null, overloadTimer: 1 });
    const done = fight({ phase: 3, telegraph: null, overloadTimer: 4 });
    const effects = effectsBetween(armed, done)!;
    const lit = (mayFlash: boolean) => drawingOf(done, frameAt(effects, 0, mayFlash)).includes('fillStyle=rgba(255, 237, 213, 0.700)');
    expect([lit(true), lit(false)]).toEqual([true, false]);
  });
});

describe('a whole run', () => {
  it('never changes a state, and every effect ends', () => {
    let seen = 0;
    for (const seed of ['1', '2', '4', '5', '6']) {
      let state = deepFreeze(startRun(seed));
      for (let i = 0; i < 1000 && state.status === 'playing'; i++) {
        const next = deepFreeze(applyAction(state, decide(state, 'looter')));
        const effects = effectsBetween(state, next);
        if (effects !== null) {
          seen++;
          drawingOf(next, frameAt(effects, EFFECT_MS / 3, true));
          expect(frameAt(effects, NUMBER_MS, true)).toBeNull();
          for (const hit of effects.hits) expect(hit.amount).toBeGreaterThan(0);
        }
        state = next;
      }
      expect(state.status).not.toBe('playing');
    }
    expect(seen).toBeGreaterThan(100);
  });
});
