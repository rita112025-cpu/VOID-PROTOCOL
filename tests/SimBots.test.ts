import { describe, expect, it } from 'vitest';
import type { GameState, GroundItem } from '../src/core/GameState';
import type { ItemId } from '../src/data/items';
import { WEAPON_DEFS } from '../src/data/weapons';
import type { Room } from '../src/world/GameMap';
import { arena, corridor } from './helpers/arena';
import { carrying, withPlayer } from './helpers/loadout';
import {
  HEAL_BELOW_PERCENT,
  OXYGEN_BELOW,
  attackTarget,
  decide,
  equipAction,
  exitTile,
  goalOf,
  survivalAction,
  weaponScore,
} from './sim/bots';
import { REFUSALS_BEFORE_END, STUCK_TURNS, TURN_LIMIT, runBot } from './sim/simulate';

/**
 * The balance numbers are only as good as the bots that produce them, so each
 * key decision is checked on a small hand-made scene (docs/PHASE3_PLAN.md, step 6).
 */
const quiet = (): GameState => arena(corridor(8), { player: { x: 3, y: 1 }, enemies: [] });
const onFloor = (state: GameState, items: Array<[ItemId, number]>): GameState => {
  const groundItems: GroundItem[] = items.map(([item, x], i) => ({ id: i + 1, item, position: { x, y: 1 } }));
  return { ...state, groundItems, nextItemId: items.length + 1 };
};

describe('Looter: items first, nearest first', () => {
  it('heads for the nearest item and steps toward it', () => {
    const state = onFloor(quiet(), [['medkit', 7], ['energy-cell', 1]]);
    expect(goalOf(state, 'looter')).toEqual({ x: 1, y: 1 });
    expect(decide(state, 'looter')).toEqual({ type: 'move', direction: 'left' });
  });

  it('skips an item that would not fit and goes for the next one', () => {
    const full = carrying(quiet(), ['plasma-pistol', 'assault-rifle', 'energy-blade', 'railgun', 'light-armor', 'heavy-armor', 'damage-boost', ['medkit', 9]]);
    const state = onFloor(full, [['medkit', 4], ['oxygen-canister', 7]]);
    // The Medkit stack is full and there is no free slot, so neither fits: it heads for the exit instead.
    expect(goalOf(state, 'looter')).toEqual(exitTile(state));
  });

  it('the Explorer ignores the items', () => {
    const state = onFloor(quiet(), [['medkit', 4]]);
    expect(goalOf(state, 'explorer')).toEqual(exitTile(state));
  });
});

describe('using supplies', () => {
  const at = (hp: number, oxygen: number, items: Array<ItemId | [ItemId, number]>, extra = {}) =>
    carrying(withPlayer(quiet(), { stats: { hp, maxHp: 30, oxygen }, ...extra }), items);
  const half = (30 * HEAL_BELOW_PERCENT) / 100;

  it('a Medkit below half health, not at half', () => {
    expect(survivalAction(at(half - 1, 100, ['medkit']))).toEqual({ type: 'useItem', item: 'medkit' });
    expect(survivalAction(at(half, 100, ['medkit']))).toBeNull();
    expect(survivalAction(at(1, 100, []))).toBeNull();
  });

  it('an Oxygen Canister below the oxygen threshold, not at it', () => {
    expect(survivalAction(at(30, OXYGEN_BELOW - 1, ['oxygen-canister']))).toEqual({ type: 'useItem', item: 'oxygen-canister' });
    expect(survivalAction(at(30, OXYGEN_BELOW, ['oxygen-canister']))).toBeNull();
  });

  it('nothing once the item action of the turn is spent', () => {
    expect(survivalAction(at(1, 1, ['medkit', 'oxygen-canister'], { itemUsesLeft: 0 }))).toBeNull();
  });

  it('decide puts healing before attacking', () => {
    const fight = arena(corridor(6), { player: { x: 2, y: 1 }, enemies: [{ kind: 'robot', position: { x: 1, y: 1 } }] });
    const hurt = carrying(withPlayer(fight, { stats: { hp: 3 } }), ['medkit']);
    expect(decide(hurt, 'looter')).toEqual({ type: 'useItem', item: 'medkit' });
  });
});

describe('equipment choices', () => {
  it('fills an empty slot', () => {
    expect(equipAction(carrying(quiet(), ['light-armor']))).toEqual({ type: 'equip', item: 'light-armor' });
  });

  it('swaps a weapon only for a better one', () => {
    const blade = withPlayer(quiet(), { equipment: { weapon: 'energy-blade' } });
    expect(weaponScore(blade, 'plasma-pistol')).toBeLessThan(weaponScore(blade, 'energy-blade'));
    expect(equipAction(carrying(blade, ['plasma-pistol']))).toBeNull();
    expect(weaponScore(blade, 'railgun')).toBeGreaterThan(weaponScore(blade, 'energy-blade'));
    expect(equipAction(carrying(blade, ['railgun']))).toEqual({ type: 'equip', item: 'railgun' });
  });

  it('a Railgun without the energy to fire is worth nothing', () => {
    const blade = withPlayer(quiet(), { equipment: { weapon: 'energy-blade' }, stats: { energy: WEAPON_DEFS.railgun.energyCost - 1 } });
    expect(weaponScore(blade, 'railgun')).toBe(0);
    expect(equipAction(carrying(blade, ['railgun']))).toBeNull();
  });
});

describe('fighting', () => {
  it('the Fighter picks the nearest enemy in reach and attacks it', () => {
    const state = withPlayer(
      arena(corridor(8), {
        player: { x: 4, y: 1 },
        enemies: [
          { kind: 'drone', position: { x: 7, y: 1 } },
          { kind: 'robot', position: { x: 5, y: 1 } },
        ],
      }),
      { equipment: { weapon: 'assault-rifle' }, attacksLeft: 2 },
    );
    expect(attackTarget(state, 'fighter')?.id).toBe(2);
    expect(decide(state, 'fighter')).toEqual({ type: 'attack', targetId: 2 });
  });

  it('out of reach, the Fighter walks toward the enemy', () => {
    const state = arena(corridor(8), { player: { x: 2, y: 1 }, enemies: [{ kind: 'robot', position: { x: 6, y: 1 } }] });
    expect(attackTarget(state, 'fighter')).toBeNull();
    expect(decide(state, 'fighter')).toEqual({ type: 'move', direction: 'right' });
  });

  it('the Explorer leaves an idle enemy alone but hits one that chases it', () => {
    const idle = arena(corridor(6), { player: { x: 2, y: 1 }, enemies: [{ kind: 'robot', position: { x: 1, y: 1 } }] });
    expect(attackTarget(idle, 'explorer')).toBeNull();
    const chasing = arena(corridor(6), {
      player: { x: 2, y: 1 },
      enemies: [{ kind: 'robot', position: { x: 1, y: 1 }, aiState: 'chase', lastSeen: { x: 2, y: 1 } }],
    });
    expect(decide(chasing, 'explorer')).toEqual({ type: 'attack', targetId: 1 });
  });

  it('an idle enemy blocking the only way is fought even by the Explorer', () => {
    const blocked = arena(['#######', '#....E#', '#######'], { player: { x: 2, y: 1 }, enemies: [{ kind: 'robot', position: { x: 3, y: 1 }, hp: 900, maxHp: 900 }] });
    expect(attackTarget(blocked, 'explorer')).toBeNull();
    expect(decide(blocked, 'explorer')).toEqual({ type: 'attack', targetId: 1 });
  });

  it('a waiting skill choice comes before everything', () => {
    const state = withPlayer(quiet(), { skillOffer: ['tough-hide', 'pulse-wave'], skillPicks: 1 });
    expect(decide(state, 'fighter')).toEqual({ type: 'chooseSkill', skill: 'tough-hide' });
  });
});

describe('running a bot on a hand-made floor', () => {
  /** Rooms: start (x 1..3) and exit (x 6..8) on one corridor, the exit tile at x = 8. */
  function twoRooms(rows: string[]): GameState {
    const base = arena(rows, { player: { x: 1, y: 1 }, enemies: [] });
    const rooms: Room[] = [
      { id: 0, x: 1, y: 1, w: 3, h: 1, type: 'start' },
      { id: 1, x: 6, y: 1, w: 3, h: 1, type: 'exit' },
    ];
    return { ...base, map: { ...base.map, rooms, startRoomId: 0, exitRoomId: 1, bossRoomId: 1 } };
  }

  it('the Explorer walks into the exit room and the run counts as reached', () => {
    const result = runBot('hand', 'explorer', { start: twoRooms(['##########', '#.......E#', '##########']) });
    expect(result.outcome).toBe('reached');
    expect(result.turns).toBeLessThan(5);
  });

  it('a bot that cannot get anywhere is reported as stuck, well before the turn limit', () => {
    const walledOff = twoRooms(['##########', '#...#...E#', '##########']);
    const result = runBot('walled', 'explorer', { start: walledOff });
    expect(result.outcome).toBe('stuck');
    expect(result.turns).toBeLessThanOrEqual(walledOff.turn + STUCK_TURNS + 1);
    expect(result.turns).toBeLessThan(TURN_LIMIT);
  });

  it('refused actions do not loop: after a few the bot ends its turn', () => {
    // A full inventory beside a Medkit the Looter cannot take: it must still finish.
    const full = carrying(twoRooms(['##########', '#...#...E#', '##########']), ['plasma-pistol', 'assault-rifle', 'energy-blade', 'railgun', 'light-armor', 'heavy-armor', 'damage-boost', 'critical-chance']);
    let steps = 0;
    const result = runBot('refuse', 'looter', { start: full, onStep: () => (steps += 1) });
    expect(['stuck', 'reached']).toContain(result.outcome);
    expect(REFUSALS_BEFORE_END).toBeGreaterThan(0);
    expect(steps).toBeLessThan(TURN_LIMIT * 20);
  });
});
