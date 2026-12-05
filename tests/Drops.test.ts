import { describe, expect, it } from 'vitest';
import { applyAction } from '../src/core/GameEngine';
import type { GameState } from '../src/core/GameState';
import { DROP_CHANCE_PERCENT, DROP_WEIGHTS } from '../src/data/balance';
import { itemName } from '../src/data/items';
import { rollDrop } from '../src/world/LootSpawner';
import { arena, corridor } from './helpers/arena';
import { expectSavable, viaJson, withPlayer } from './helpers/loadout';

const SEED = 'drop-run';

/** The first enemy id (from 1) for which `wants` is true of its drop result. */
function findId(seed: string, floor: number, wants: (drop: ReturnType<typeof rollDrop>) => boolean): number {
  for (let id = 1; id < 500; id++) if (wants(rollDrop(seed, floor, id))) return id;
  throw new Error('no such enemy id');
}

/** A one-hit Drone next to the player, with the run seed set so its drop is known. */
function kill(enemyId: number, extra: Partial<GameState> = {}): { before: GameState; after: GameState } {
  const base = arena(corridor(5), { player: { x: 2, y: 1 }, enemies: [{ kind: 'drone', id: enemyId, position: { x: 1, y: 1 }, hp: 1, maxHp: 1 }] });
  const before: GameState = { ...base, seed: SEED, ...extra };
  return { before, after: applyAction(before, { type: 'attack', targetId: enemyId }) };
}

describe('rollDrop', () => {
  it('is the same every time for the same seed, floor and enemy', () => {
    for (let id = 1; id <= 50; id++) expect(rollDrop('x', 1, id)).toBe(rollDrop('x', 1, id));
  });

  it('only ever names a consumable from the drop table, and all of them appear', () => {
    const seen = new Set<string>();
    for (let id = 1; id <= 3000; id++) {
      const drop = rollDrop(SEED, 1, id);
      if (drop !== null) seen.add(drop);
    }
    expect([...seen].sort()).toEqual(Object.keys(DROP_WEIGHTS).sort());
  });

  it('drops about as often as the chance says (a wide band: it is a fixed, repeatable count)', () => {
    let drops = 0;
    for (let id = 1; id <= 3000; id++) if (rollDrop(SEED, 1, id) !== null) drops += 1;
    const share = (drops / 3000) * 100;
    expect(share).toBeGreaterThan(DROP_CHANCE_PERCENT - 7);
    expect(share).toBeLessThan(DROP_CHANCE_PERCENT + 7);
  });

  it('changes with the seed and the floor', () => {
    const row = (seed: string, floor: number) => Array.from({ length: 60 }, (_, i) => rollDrop(seed, floor, i + 1)).join();
    expect(row('a', 1)).not.toBe(row('b', 1));
    expect(row('a', 1)).not.toBe(row('a', 2));
  });
});

describe('a kill that drops', () => {
  const id = findId(SEED, 1, (d) => d !== null);
  const expected = rollDrop(SEED, 1, id)!;

  it('leaves the item where the enemy fell, with the next item id, and tells it on the kill line itself', () => {
    const { before, after } = kill(id);
    expect(after.groundItems).toEqual([{ id: before.nextItemId, item: expected, position: { x: 1, y: 1 } }]);
    expect(after.nextItemId).toBe(before.nextItemId + 1);
    expect(after.log).toHaveLength(before.log.length + 1);
    const line = after.log.at(-1)!.message;
    expect(line).toContain('擊敗');
    expect(line).toContain(itemName(expected));
    expectSavable(after);
    expect(viaJson(after)).toEqual(after);
  });

  it('adds to items already on the floor, keeping ids ascending', () => {
    const existing = [{ id: 4, item: 'medkit' as const, position: { x: 3, y: 1 } }];
    const { after } = kill(id, { groundItems: existing, nextItemId: 5 });
    expect(after.groundItems.map((g) => g.id)).toEqual([4, 5]);
    expectSavable(after);
  });

  it('does not touch the run random generator', () => {
    const { before, after } = kill(id);
    expect(after.rngState).toBe(before.rngState);
  });

  it('is the same drop whenever the enemy is killed', () => {
    const early = kill(id).after.groundItems[0]!.item;
    const late = kill(id, { turn: 37 }).after.groundItems[0]!.item;
    expect(late).toBe(early);
  });

  it('does not depend on which weapon killed it', () => {
    const base = kill(id).before;
    const armed = withPlayer(base, { equipment: { weapon: 'plasma-pistol' } });
    const after = applyAction(armed, { type: 'attack', targetId: id });
    expect(after.groundItems[0]!.item).toBe(expected);
  });
});

describe('a kill that does not drop', () => {
  const id = findId(SEED, 1, (d) => d === null);

  it('leaves the floor alone and mentions no drop', () => {
    const { before, after } = kill(id);
    expect(after.groundItems).toEqual(before.groundItems);
    expect(after.nextItemId).toBe(before.nextItemId);
    expect(after.log).toHaveLength(before.log.length + 1);
    expect(after.log.at(-1)!.message).toContain('擊敗');
    expect(after.log.at(-1)!.message).not.toContain('掉落');
  });
});

describe('a hit that does not kill', () => {
  it('never drops anything', () => {
    const base = arena(corridor(5), { player: { x: 2, y: 1 }, enemies: [{ kind: 'drone', id: 1, position: { x: 1, y: 1 }, hp: 900, maxHp: 900 }] });
    const after = applyAction({ ...base, seed: SEED }, { type: 'attack', targetId: 1 });
    expect(after.groundItems).toEqual([]);
    expect(after.nextItemId).toBe(base.nextItemId);
  });
});
