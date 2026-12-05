import { describe, expect, it } from 'vitest';
import { applyAction } from '../src/core/GameEngine';
import type { GameState, GroundItem } from '../src/core/GameState';
import { hasGameplayChange } from '../src/core/stateChange';
import { INVENTORY_CAPACITY, STACK_LIMIT } from '../src/data/balance';
import type { ItemId } from '../src/data/items';
import { ITEM_USES_PER_TURN } from '../src/entities/Player';
import { arena, corridor } from './helpers/arena';
import { carrying, expectSavable, onlyLogged, withPlayer } from './helpers/loadout';

const quiet = (): GameState => arena(corridor(6), { player: { x: 2, y: 1 }, enemies: [] });

/** Items on the tile to the right of the player (x = 3), in the order given (ids 1, 2, …). */
function withFloorItems(state: GameState, items: ItemId[], at = { x: 3, y: 1 }): GameState {
  const groundItems: GroundItem[] = items.map((item, i) => ({ id: i + 1, item, position: { ...at } }));
  return { ...state, groundItems, nextItemId: items.length + 1 };
}
const right = (state: GameState): GameState => applyAction(state, { type: 'move', direction: 'right' });
const names = (state: GameState) => state.player.inventory.map((s) => `${s.item}x${s.count}`);

describe('walking onto an item picks it up', () => {
  it('moves it into the inventory and off the floor; it costs only the step', () => {
    const state = withFloorItems(quiet(), ['medkit']);
    const next = right(state);
    expect(names(next)).toEqual(['medkitx1']);
    expect(next.groundItems).toEqual([]);
    expect(next.player.movesLeft).toBe(state.player.movesLeft - 1);
    expect(next.player.itemUsesLeft).toBe(ITEM_USES_PER_TURN);
    expect(next.log.at(-1)!.message).toContain('撿到');
    expectSavable(next);
    expect(hasGameplayChange(state, next)).toBe(true);
  });

  it('stacks onto the same consumable already carried', () => {
    const state = withFloorItems(carrying(quiet(), [['medkit', 2]]), ['medkit']);
    expect(names(right(state))).toEqual(['medkitx3']);
  });

  it('takes equipment into a slot of its own', () => {
    const state = withFloorItems(carrying(quiet(), ['railgun']), ['railgun']);
    expect(names(right(state))).toEqual(['railgunx1', 'railgunx1']);
  });

  it('several items on one tile are taken in id order', () => {
    const state = withFloorItems(quiet(), ['railgun', 'medkit', 'energy-cell']);
    const next = right(state);
    expect(names(next)).toEqual(['railgunx1', 'medkitx1', 'energy-cellx1']);
    expect(next.groundItems).toEqual([]);
  });

  it('walking back over the same tile finds nothing more', () => {
    const state = withFloorItems(quiet(), ['medkit']);
    const there = right(state);
    const back = applyAction(there, { type: 'move', direction: 'left' });
    const again = right(back);
    expect(names(again)).toEqual(['medkitx1']);
    expect(again.log).toHaveLength(back.log.length);
  });

  it('only items on the tile moved to are taken', () => {
    const state = withFloorItems(quiet(), ['medkit'], { x: 4, y: 1 });
    const next = right(state);
    expect(next.player.inventory).toEqual([]);
    expect(next.groundItems).toHaveLength(1);
  });

  it('an item under the player at the start is not taken until they step onto it', () => {
    const state = withFloorItems(quiet(), ['medkit'], { x: 2, y: 1 });
    expect(state.player.inventory).toEqual([]);
    const away = right(state);
    const back = applyAction(away, { type: 'move', direction: 'left' });
    expect(names(back)).toEqual(['medkitx1']);
  });

  it('a step that does not happen picks nothing up (wall, enemy, no moves left)', () => {
    const walled = withFloorItems(quiet(), ['medkit'], { x: 0, y: 1 });
    const intoWall = applyAction({ ...walled, player: { ...walled.player, position: { x: 1, y: 1 } } }, { type: 'move', direction: 'left' });
    expect(intoWall.groundItems).toHaveLength(1);

    const noMoves = withPlayer(withFloorItems(quiet(), ['medkit']), { movesLeft: 0 });
    const refused = right(noMoves);
    expect(onlyLogged(noMoves, refused)).toBe(true);
    expect(refused.groundItems).toHaveLength(1);

    const blocked = arena(corridor(6), { player: { x: 2, y: 1 }, enemies: [{ kind: 'robot', position: { x: 3, y: 1 } }] });
    const withItem = withFloorItems(blocked, ['medkit']);
    const bumped = right(withItem);
    expect(bumped.groundItems).toHaveLength(1);
    expect(bumped.player.position).toEqual({ x: 2, y: 1 });
  });
});

describe('what does not fit stays on the floor', () => {
  const fullOfEquipment: ItemId[] = ['plasma-pistol', 'assault-rifle', 'energy-blade', 'railgun', 'light-armor', 'heavy-armor', 'damage-boost', 'critical-chance'];

  it('a full inventory leaves the item, writes one line, and still costs the step', () => {
    const full = carrying(quiet(), fullOfEquipment);
    expect(full.player.inventory).toHaveLength(INVENTORY_CAPACITY);
    const state = withFloorItems(full, ['medkit']);
    const next = right(state);
    expect(next.player.inventory).toEqual(full.player.inventory);
    expect(next.groundItems).toEqual(state.groundItems);
    expect(next.log).toHaveLength(state.log.length + 1);
    expect(next.log.at(-1)!.message).toContain('背包已滿');
    expect(next.player.movesLeft).toBe(state.player.movesLeft - 1);
    expect(next.player.itemUsesLeft).toBe(state.player.itemUsesLeft);
    expectSavable(next);
  });

  it('a stack already at the limit takes no more, even with free slots', () => {
    const state = withFloorItems(carrying(quiet(), [['medkit', STACK_LIMIT]]), ['medkit']);
    const next = right(state);
    expect(names(next)).toEqual([`medkitx${STACK_LIMIT}`]);
    expect(next.groundItems).toHaveLength(1);
    expect(next.log.at(-1)!.message).toContain('背包已滿');
  });

  it('with one free slot the first item (lowest id) is taken and the rest stay, one line each', () => {
    const sevenSlots = carrying(quiet(), fullOfEquipment.slice(0, INVENTORY_CAPACITY - 1));
    const state = withFloorItems(sevenSlots, ['medkit', 'oxygen-canister', 'energy-cell']);
    const next = right(state);
    expect(next.player.inventory.at(-1)).toEqual({ item: 'medkit', count: 1 });
    expect(next.groundItems.map((g) => [g.id, g.item])).toEqual([[2, 'oxygen-canister'], [3, 'energy-cell']]);
    const lines = next.log.slice(state.log.length).map((e) => e.message);
    expect(lines).toHaveLength(3);
    expect(lines[0]).toContain('撿到');
    expect(lines[1]).toContain('背包已滿');
    expect(lines[2]).toContain('背包已滿');
  });

  it('a later item that stacks is still taken after an earlier one did not fit', () => {
    // Slots full, but a medkit stack exists: the equipment on the floor cannot fit, the medkit can.
    const full = carrying(quiet(), [['medkit', 2], ...fullOfEquipment.slice(0, INVENTORY_CAPACITY - 1)]);
    expect(full.player.inventory).toHaveLength(INVENTORY_CAPACITY);
    const state = withFloorItems(full, ['railgun', 'medkit']);
    const next = right(state);
    expect(next.groundItems.map((g) => g.item)).toEqual(['railgun']);
    expect(next.player.inventory[0]).toEqual({ item: 'medkit', count: 3 });
  });
});
