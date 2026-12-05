import { describe, expect, it } from 'vitest';
import { applyAction, createNewGame } from '../src/core/GameEngine';
import type { GameState } from '../src/core/GameState';
import { DIRECTIONS, step } from '../src/core/geometry';
import { hasGameplayChange } from '../src/core/stateChange';
import { isPassable } from '../src/world/GameMap';
import { autosaveOnChange } from '../src/systems/Autosave';
import { createSaveSystem, slotKey, type SaveSystem, type StorageLike } from '../src/systems/SaveSystem';

function memoryStorage(): StorageLike & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
  };
}

function openDirection(state: GameState) {
  const dir = DIRECTIONS.find((d) => isPassable(state.map, step(state.player.position, d)));
  if (!dir) throw new Error('player is boxed in');
  return dir;
}

/** Walks left until a wall is directly to the left, so a bump is guaranteed. */
function besideWall(state: GameState): GameState {
  let s = state;
  while (isPassable(s.map, step(s.player.position, 'left'))) {
    if (s.player.movesLeft === 0) s = applyAction(s, { type: 'endTurn' });
    s = applyAction(s, { type: 'move', direction: 'left' });
  }
  return s.player.movesLeft === 0 ? applyAction(s, { type: 'endTurn' }) : s;
}

/**
 * Reproduces defect A: auto slot holds a later run (turn 2), manual slot an
 * older one (turn 15-like). Returns the save system and the loaded manual state.
 */
function loadedManualScenario(): { storage: ReturnType<typeof memoryStorage>; saves: SaveSystem; loaded: GameState; autoBefore: string } {
  const storage = memoryStorage();
  let clock = 1;
  const saves = createSaveSystem({ storage, now: () => clock++ });

  const manualRun = applyAction(createNewGame('manual-run'), { type: 'endTurn' });
  const autoRun = applyAction(createNewGame('auto-run'), { type: 'endTurn' });
  saves.save('manual', manualRun);
  saves.save('auto', autoRun);

  const loaded = saves.load('manual');
  if (loaded.kind !== 'ok') throw new Error('manual save should load');
  return { storage, saves, loaded: loaded.state, autoBefore: storage.data.get(slotKey('auto'))! };
}

describe('hasGameplayChange', () => {
  it('is false for the very same state', () => {
    const state = createNewGame('same');
    expect(hasGameplayChange(state, state)).toBe(false);
  });

  it('is false for an equal copy, e.g. a freshly loaded save', () => {
    const state = createNewGame('copy');
    expect(hasGameplayChange(state, structuredClone(state))).toBe(false);
  });

  it('ignores log-only differences', () => {
    const state = createNewGame('log');
    const noisy = { ...state, log: [...state.log, { turn: 1, message: 'noise' }] };
    expect(hasGameplayChange(state, noisy)).toBe(false);
  });

  it('is false after bumping into a wall', () => {
    const ready = besideWall(createNewGame('bump'));
    expect(hasGameplayChange(ready, applyAction(ready, { type: 'move', direction: 'left' }))).toBe(false);
  });

  it('is false after a move refused for lack of movement (log-only change)', () => {
    const base = createNewGame('no-moves');
    const exhausted = { ...base, player: { ...base.player, movesLeft: 0 } };
    const refused = applyAction(exhausted, { type: 'move', direction: openDirection(exhausted) });
    expect(refused).not.toBe(exhausted);
    expect(hasGameplayChange(exhausted, refused)).toBe(false);
  });

  it('detects changes nested deep in the state, not just top-level fields', () => {
    // Each clone differs from the original in exactly one nested value.
    const state = createNewGame('deep');
    const lastTile = state.map.tiles.length - 1;

    const tileChanged = structuredClone(state);
    tileChanged.map.tiles[lastTile] = tileChanged.map.tiles[lastTile] === 'wall' ? 'floor' : 'wall';
    expect(hasGameplayChange(state, tileChanged)).toBe(true);

    const hpChanged = structuredClone(state);
    hpChanged.player.stats.hp -= 1;
    expect(hasGameplayChange(state, hpChanged)).toBe(true);

    const roomChanged = structuredClone(state);
    roomChanged.map.rooms[0]!.w += 1;
    expect(hasGameplayChange(state, roomChanged)).toBe(true);
  });

  it('detects movement, turn and RNG changes', () => {
    const state = createNewGame('change');
    expect(hasGameplayChange(state, applyAction(state, { type: 'move', direction: openDirection(state) }))).toBe(true);
    expect(hasGameplayChange(state, applyAction(state, { type: 'endTurn' }))).toBe(true);
    expect(hasGameplayChange(state, { ...state, rngState: (state.rngState + 1) >>> 0 })).toBe(true);
  });
});

describe('autosave after loading the manual save (defect A)', () => {
  it('leaves the auto slot untouched when nothing is done after loading', () => {
    const { storage, saves, loaded, autoBefore } = loadedManualScenario();
    expect(autosaveOnChange(saves, loaded, loaded)).toEqual({ written: false });
    expect(storage.data.get(slotKey('auto'))).toBe(autoBefore);
  });

  it('leaves the auto slot untouched when only the menu is opened and closed', () => {
    const { storage, saves, loaded, autoBefore } = loadedManualScenario();
    // Visiting the menu does not dispatch any game action, so the state passed on is the loaded one.
    const afterMenu = loaded;
    expect(autosaveOnChange(saves, loaded, afterMenu).written).toBe(false);
    expect(storage.data.get(slotKey('auto'))).toBe(autoBefore);
  });

  it('leaves the auto slot untouched after rejected actions', () => {
    const { storage, saves, loaded } = loadedManualScenario();
    // Reach a wall first; that walk is a real change, so it becomes the new baseline.
    const ready = besideWall(loaded);
    autosaveOnChange(saves, loaded, ready);
    const autoAtWall = storage.data.get(slotKey('auto'));

    const bumped = applyAction(ready, { type: 'move', direction: 'left' });
    expect(autosaveOnChange(saves, ready, bumped).written).toBe(false);

    // With no movement left, any move is refused (only a log line is added).
    const exhausted = { ...ready, player: { ...ready.player, movesLeft: 0 } };
    const refused = applyAction(exhausted, { type: 'move', direction: 'right' });
    expect(refused.log.length).toBeGreaterThan(exhausted.log.length);
    expect(autosaveOnChange(saves, exhausted, refused).written).toBe(false);

    expect(storage.data.get(slotKey('auto'))).toBe(autoAtWall);
  });

  it('updates the auto slot after a valid move', () => {
    const { storage, saves, loaded, autoBefore } = loadedManualScenario();
    const moved = applyAction(loaded, { type: 'move', direction: openDirection(loaded) });

    const outcome = autosaveOnChange(saves, loaded, moved);
    expect(outcome.written && outcome.result.ok).toBe(true);
    expect(storage.data.get(slotKey('auto'))).not.toBe(autoBefore);
    const auto = saves.load('auto');
    expect(auto.kind === 'ok' && auto.state).toEqual(moved);
  });

  it('starts a new game without overwriting the auto slot until the first real action', () => {
    const { storage, saves, autoBefore } = loadedManualScenario();
    const fresh = createNewGame('brand-new');
    expect(autosaveOnChange(saves, fresh, fresh).written).toBe(false);
    expect(storage.data.get(slotKey('auto'))).toBe(autoBefore);
  });
});
