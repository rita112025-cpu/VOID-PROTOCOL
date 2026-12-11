import { describe, expect, it } from 'vitest';
import { dialogOptionIndex, pendingDialog } from '../src/components/dialogKeys';
import { eventOptions } from '../src/components/eventView';
import { winSummary } from '../src/components/playerView';
import { refusalOf } from '../src/components/trial';
import { createNewGame, startRun } from '../src/core/GameEngine';
import type { GameState } from '../src/core/GameState';
import { manhattan } from '../src/core/geometry';
import type { EventKind } from '../src/data/events';
import { createEnemy } from '../src/entities/Enemy';
import { bossOverlay } from '../src/rendering/bossOverlays';
import { getTile } from '../src/world/GameMap';
import { hasLineOfSight } from '../src/world/LineOfSight';
import { carrying, withPlayer } from './helpers/loadout';

const base = (): GameState => createNewGame('phase4-ui');

/** A run with a pending event of the given kind (the room itself is the run's first event room). */
const pendingEvent = (kind: EventKind, patch: (state: GameState) => GameState = (s) => s): GameState => {
  const run = startRun('phase4-ui');
  const event = run.events[0]!;
  return patch({ ...run, pendingEvent: { roomId: event.roomId, kind } });
};

const key = (k: string, extra = {}) => ({
  key: k,
  repeat: false,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  target: 'other' as const,
  ...extra,
});

describe('event dialog rows: the options and the engine reason when one cannot be chosen', () => {
  it('no pending event means no rows', () => {
    expect(eventOptions(base())).toEqual([]);
  });

  it('an option short on energy is disabled with the engine reason; the others are free', () => {
    const broke = pendingEvent('power-failure', (s) => withPlayer(s, { stats: { energy: 0 } }));
    expect(eventOptions(broke).map((r) => [r.option, r.label, r.blockedReason])).toEqual([
      ['A', '修復', '能源不足（需要 5）。'],
      ['B', '強行拆除', null],
      ['C', '放棄', null],
    ]);
    const rich = pendingEvent('power-failure', (s) => withPlayer(s, { stats: { energy: 10 } }));
    expect(eventOptions(rich).map((r) => r.blockedReason)).toEqual([null, null, null]);
  });

  it('rescue needs a medkit; the turret hack and the AI reboot need energy', () => {
    expect(eventOptions(pendingEvent('trapped-survivor')).map((r) => r.blockedReason)).toEqual([
      '沒有醫療包。',
      null,
      null,
    ]);
    const withMedkit = pendingEvent('trapped-survivor', (s) => carrying(s, ['medkit']));
    expect(eventOptions(withMedkit).map((r) => r.blockedReason)).toEqual([null, null, null]);
    expect(eventOptions(pendingEvent('rogue-turret', (s) => withPlayer(s, { stats: { energy: 0 } }))).map((r) => r.blockedReason)).toEqual([
      '能源不足（需要 6）。',
      null,
      null,
    ]);
    expect(eventOptions(pendingEvent('ai-malfunction', (s) => withPlayer(s, { stats: { energy: 0 } }))).map((r) => r.blockedReason)).toEqual([
      '能源不足（需要 5）。',
      null,
      null,
    ]);
  });

  it('the chance events have no disabled option, and the labels come from the event table', () => {
    const lab = pendingEvent('mystery-lab');
    expect(eventOptions(lab).map((r) => [r.option, r.label, r.blockedReason])).toEqual([
      ['A', '注射血清', null],
      ['B', '搜刮', null],
      ['C', '離開', null],
    ]);
    expect(eventOptions(pendingEvent('supply-crate')).map((r) => r.blockedReason)).toEqual([null, null, null]);
  });

  it('a pending event blocks every other action with the engine message', () => {
    const state = pendingEvent('supply-crate');
    expect(refusalOf(state, { type: 'move', direction: 'up' })).toBe('請先處理事件。');
    expect(refusalOf(state, { type: 'endTurn' })).toBe('請先處理事件。');
    expect(refusalOf(state, { type: 'attack', targetId: 1 })).toBe('請先處理事件。');
  });

  it('asking for a reason changes nothing (the trial is pure)', () => {
    const state = pendingEvent('power-failure', (s) => withPlayer(s, { stats: { energy: 0 } }));
    const snapshot = structuredClone(state);
    expect(refusalOf(state, { type: 'chooseEvent', option: 'A' })).toBe('能源不足（需要 5）。');
    expect(state).toEqual(snapshot);
  });
});

describe('dialog keys: the pending event owns the keyboard first, then a skill offer', () => {
  it('no dialog, an event, a skill offer, and both at once', () => {
    expect(pendingDialog(base())).toBeNull();
    expect(pendingDialog(pendingEvent('supply-crate'))).toBe('event');
    const offer = withPlayer(base(), { skillOffer: ['tough-hide'], skillPicks: 1 });
    expect(pendingDialog(offer)).toBe('skill');
    const both = { ...pendingEvent('supply-crate'), player: offer.player };
    expect(pendingDialog(both)).toBe('event');
  });

  it('1..3 pick the event option; anything else is ignored, not sent and not logged', () => {
    const state = pendingEvent('supply-crate');
    expect(dialogOptionIndex(state, key('1'))).toBe(0);
    expect(dialogOptionIndex(state, key('3'))).toBe(2);
    for (const k of ['0', '4', ' ', 'Enter', 'f', 'ArrowUp', 'Escape']) {
      expect(dialogOptionIndex(state, key(k)), k).toBeNull();
    }
    expect(dialogOptionIndex(state, key('1', { repeat: true }))).toBeNull();
    expect(dialogOptionIndex(state, key('1', { ctrlKey: true }))).toBeNull();
    expect(dialogOptionIndex(state, key('1', { target: 'text' }))).toBeNull();
  });

  it('a skill offer still takes 1..n once the event is gone', () => {
    const offer = withPlayer(base(), { skillOffer: ['tough-hide', 'pulse-wave'], skillPicks: 1 });
    expect(dialogOptionIndex(offer, key('2'))).toBe(1);
    expect(dialogOptionIndex(offer, key('3'))).toBeNull();
    expect(dialogOptionIndex(base(), key('1'))).toBeNull();
  });
});

describe('boss overlay: what the map draws for the boss fight', () => {
  const run = startRun('boss-ui');
  const overseer = run.enemies.find((enemy) => enemy.kind === 'overseer')!;

  it('a dormant boss on the map: phase 1, no lock, no shield, no blast', () => {
    const overlay = bossOverlay(run)!;
    expect(overlay.position).toEqual(overseer.position);
    expect(overlay.phase).toBe(1);
    expect(overlay.hp).toBe(90);
    expect(overlay.maxHp).toBe(90);
    expect(overlay.dormant).toBe(true);
    expect(overlay.telegraph).toBeNull();
    expect(overlay.shielded).toBe(false);
    expect(overlay.blast).toBeNull();
  });

  it('no boss on the floor means no overlay', () => {
    expect(bossOverlay(base())).toBeNull();
    expect(bossOverlay({ ...run, boss: null, bossEncounter: 'none' as const })).toBeNull();
  });

  it('the cross lock is passed through as-is', () => {
    const locked: GameState = {
      ...run,
      boss: { ...run.boss!, telegraph: [overseer.position, { x: overseer.position.x + 1, y: overseer.position.y }] },
    };
    expect(bossOverlay(locked)!.telegraph).toEqual([
      overseer.position,
      { x: overseer.position.x + 1, y: overseer.position.y },
    ]);
  });

  it('a living summon shields the boss', () => {
    const summoned = { ...createEnemy('drone', run.nextEnemyId, overseer.position), summoned: true };
    expect(bossOverlay({ ...run, enemies: [...run.enemies, summoned] })!.shielded).toBe(true);
    const dead: GameState = { ...run, enemies: run.enemies.filter((enemy) => !enemy.summoned) };
    expect(bossOverlay(dead)!.shielded).toBe(false);
  });

  it('blast rings only at countdown 1 in phase 3: inner needs no sight, outer needs it', () => {
    const armed: GameState = { ...run, boss: { ...run.boss!, phase: 3, overloadTimer: 1 } };
    const overlay = bossOverlay(armed)!;
    expect(overlay.blast).not.toBeNull();
    const { inner, outer } = overlay.blast!;
    expect(inner).toContainEqual(overseer.position);
    for (const tile of inner) {
      expect(manhattan(overseer.position, tile)).toBeLessThanOrEqual(2);
      expect(getTile(run.map, tile)).not.toBe('wall');
    }
    for (const tile of outer) {
      const distance = manhattan(overseer.position, tile);
      expect(distance).toBeGreaterThanOrEqual(3);
      expect(distance).toBeLessThanOrEqual(6);
      expect(hasLineOfSight(run.map, overseer.position, tile)).toBe(true);
    }
    // No tile at 3..6 without sight may appear in the outer ring.
    for (let y = 0; y < run.map.height; y++) {
      for (let x = 0; x < run.map.width; x++) {
        const tile = { x, y };
        const distance = manhattan(overseer.position, tile);
        if (distance >= 3 && distance <= 6 && !hasLineOfSight(run.map, overseer.position, tile)) {
          expect(outer).not.toContainEqual(tile);
        }
      }
    }
    expect(bossOverlay({ ...run, boss: { ...run.boss!, phase: 3, overloadTimer: 2 } })!.blast).toBeNull();
    expect(bossOverlay({ ...run, boss: { ...run.boss!, phase: 2, overloadTimer: 1 } })!.blast).toBeNull();
  });
});

describe('victory card: what it shows', () => {
  it('turn, seed and level of the run just ended', () => {
    const won: GameState = { ...base(), turn: 42, seed: 'win-seed', status: 'won' };
    expect(winSummary(withPlayer(won, { stats: { level: 5 } }))).toEqual({ turn: 42, seed: 'win-seed', level: 5 });
  });
});
