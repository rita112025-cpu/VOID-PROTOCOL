import { describe, expect, it } from 'vitest';
import { INVENTORY_CAPACITY, STACK_LIMIT } from '../src/data/balance';
import { CONSUMABLE_IDS, EQUIPMENT_IDS } from '../src/data/items';
import type { InventoryStack } from '../src/entities/Player';
import { addItem, countOf, removeItem } from '../src/systems/InventorySystem';

const fullOfEquipment = (): InventoryStack[] => EQUIPMENT_IDS.slice(0, INVENTORY_CAPACITY).map((item) => ({ item, count: 1 }));

describe('addItem', () => {
  it('starts a stack for a new consumable and stacks the same one', () => {
    const one = addItem([], 'medkit')!;
    expect(one).toEqual([{ item: 'medkit', count: 1 }]);
    expect(addItem(one, 'medkit')).toEqual([{ item: 'medkit', count: 2 }]);
  });

  it('a stack stops at the stack limit: a full stack takes no more (one consumable never uses two slots)', () => {
    const full: InventoryStack[] = [{ item: 'medkit', count: STACK_LIMIT }];
    expect(addItem(full, 'medkit')).toBeNull();
    expect(addItem([{ item: 'medkit', count: STACK_LIMIT - 1 }], 'medkit')).toEqual(full);
  });

  it('every piece of equipment takes its own slot, even two of the same', () => {
    const two = addItem(addItem([], 'railgun')!, 'railgun')!;
    expect(two).toEqual([{ item: 'railgun', count: 1 }, { item: 'railgun', count: 1 }]);
  });

  it('refuses a new slot when the inventory is full, but still stacks onto an existing consumable', () => {
    const full = fullOfEquipment();
    expect(full).toHaveLength(INVENTORY_CAPACITY);
    expect(addItem(full, 'medkit')).toBeNull();
    expect(addItem(full, 'railgun')).toBeNull();
    const withMedkit = [...full.slice(0, INVENTORY_CAPACITY - 1), { item: 'medkit' as const, count: 2 }];
    expect(addItem(withMedkit, 'medkit')).toEqual([...full.slice(0, INVENTORY_CAPACITY - 1), { item: 'medkit', count: 3 }]);
  });

  it('never mutates the inventory it is given', () => {
    const inventory: InventoryStack[] = [{ item: 'medkit', count: 1 }];
    const snapshot = structuredClone(inventory);
    const next = addItem(inventory, 'medkit')!;
    expect(inventory).toEqual(snapshot);
    expect(next).not.toBe(inventory);
    expect(next[0]).not.toBe(inventory[0]);
  });
});

describe('removeItem', () => {
  it('lowers a stack, and drops the slot when it reaches 0', () => {
    expect(removeItem([{ item: 'medkit', count: 3 }], 'medkit')).toEqual([{ item: 'medkit', count: 2 }]);
    expect(removeItem([{ item: 'medkit', count: 1 }], 'medkit')).toEqual([]);
  });

  it('removes one piece of a duplicated equipment, the first slot', () => {
    const inventory: InventoryStack[] = [{ item: 'railgun', count: 1 }, { item: 'medkit', count: 2 }, { item: 'railgun', count: 1 }];
    expect(removeItem(inventory, 'railgun')).toEqual([{ item: 'medkit', count: 2 }, { item: 'railgun', count: 1 }]);
  });

  it('returns null when the item is not carried, and never mutates', () => {
    const inventory: InventoryStack[] = [{ item: 'medkit', count: 2 }];
    const snapshot = structuredClone(inventory);
    expect(removeItem(inventory, 'energy-cell')).toBeNull();
    removeItem(inventory, 'medkit');
    expect(inventory).toEqual(snapshot);
  });
});

describe('countOf', () => {
  it('sums across slots', () => {
    expect(countOf([{ item: 'railgun', count: 1 }, { item: 'railgun', count: 1 }, { item: 'medkit', count: 4 }], 'railgun')).toBe(2);
    expect(countOf([], 'medkit')).toBe(0);
  });

  it('every consumable id can be added to an empty inventory', () => {
    for (const id of CONSUMABLE_IDS) expect(addItem([], id)).toEqual([{ item: id, count: 1 }]);
  });
});
