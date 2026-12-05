import { describe, expect, it } from 'vitest';
import { nearestTarget } from '../src/combat/targeting';
import { applyAction, startRun } from '../src/core/GameEngine';
import type { GameAction } from '../src/core/GameEngine';
import type { GameState } from '../src/core/GameState';
import { DIRECTIONS, step } from '../src/core/geometry';
import { XP_TO_NEXT } from '../src/data/balance';
import { createSaveSystem, type StorageLike } from '../src/systems/SaveSystem';
import { getTile, isPassable } from '../src/world/GameMap';
import { withPlayer } from './helpers/loadout';

/**
 * Save and load in the middle of a long run must change nothing: the same actions
 * give the same states, step by step, whether or not the game was saved and
 * loaded at step k. The script covers critical hits, skill offers and pickups.
 */
function nextAction(state: GameState, i: number): GameAction {
  const offer = state.player.skillOffer;
  if (offer !== null) return { type: 'chooseSkill', skill: offer[0]! };
  const target = nearestTarget(state);
  if (target !== null && state.player.attacksLeft > 0) return { type: 'attack', targetId: target };
  if (i % 5 === 4) return { type: 'endTurn' };
  for (let n = 0; n < 4; n++) {
    const direction = DIRECTIONS[(i + n) % 4]!;
    if (isPassable(state.map, step(state.player.position, direction))) return { type: 'move', direction };
  }
  return { type: 'endTurn' };
}

function start(seed: string): GameState {
  const run = startRun(seed);
  // An Assault Rifle with a crit chip, one kill short of a level-up, and a Medkit on every tile around the
  // start, so crits, skill offers and pickups all happen early in the script.
  const around = DIRECTIONS.map((d) => step(run.player.position, d)).filter((p) => isPassable(run.map, p) && getTile(run.map, p) !== 'exit');
  const groundItems = [
    ...run.groundItems,
    ...around.map((position, i) => ({ id: run.nextItemId + i, item: 'medkit' as const, position })),
  ];
  const armed = withPlayer(run, { equipment: { weapon: 'assault-rifle', chip: 'critical-chance' }, attacksLeft: 2, stats: { experience: XP_TO_NEXT[0]! - 1 } });
  return { ...armed, groundItems, nextItemId: run.nextItemId + around.length };
}

function roundTrip(state: GameState): GameState {
  const data = new Map<string, string>();
  const storage: StorageLike = { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) };
  const saves = createSaveSystem({ storage, now: () => 1 });
  expect(saves.save('manual', state)).toEqual({ ok: true, backupKey: null });
  const loaded = saves.load('manual');
  if (loaded.kind !== 'ok') throw new Error(`state did not load: ${JSON.stringify(loaded)}`);
  return loaded.state;
}

const STEPS = 60;
const SAVE_AT = [1, 4, 9, 15, 23, 35];
const SEEDS = Array.from({ length: 20 }, (_, i) => String(i + 1));
const events = { critsBeforeSave: 0, savedWithOffer: 0, savedWithPickups: 0, offers: 0 };

describe('saving and loading in the middle of a run changes nothing', () => {
  it.each(SEEDS)('seed %s', (seed) => {
    const continuous: GameState[] = [];
    let state = start(seed);
    for (let i = 0; i < STEPS && state.status === 'playing'; i++) {
      state = applyAction(state, nextAction(state, i));
      continuous.push(state);
      if (state.player.skillOffer !== null) events.offers += 1;
    }

    // Fixed save points, plus every step that left a skill offer waiting (an offer is chosen on the next step).
    const offerSteps = continuous.flatMap((s, i) => (s.player.skillOffer !== null ? [i + 1] : []));
    for (const k of [...new Set([...SAVE_AT, ...offerSteps])]) {
      if (k >= continuous.length) continue;
      let resumed = roundTrip(continuous[k - 1]!);
      expect(resumed, `seed ${seed} state after step ${k}`).toEqual(continuous[k - 1]);
      if (resumed.player.skillOffer !== null) events.savedWithOffer += 1;
      if (resumed.player.inventory.length > 0) events.savedWithPickups += 1;
      if (resumed.rngState !== start(seed).rngState) events.critsBeforeSave += 1;
      for (let i = k; i < continuous.length; i++) {
        resumed = applyAction(resumed, nextAction(resumed, i));
        expect(resumed, `seed ${seed} step ${i + 1} (saved at ${k})`).toEqual(continuous[i]);
      }
    }
  });

  it('the scripts above really covered crits, offers waiting for a choice, and picked-up items', () => {
    expect(events.offers, JSON.stringify(events)).toBeGreaterThan(0);
    expect(events.savedWithOffer, JSON.stringify(events)).toBeGreaterThan(0);
    expect(events.critsBeforeSave, JSON.stringify(events)).toBeGreaterThan(0);
    expect(events.savedWithPickups, JSON.stringify(events)).toBeGreaterThan(0);
  });
});
