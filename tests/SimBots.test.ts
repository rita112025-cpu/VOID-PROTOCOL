import { describe, expect, it } from 'vitest';
import { applyAction } from '../src/core/GameEngine';
import type { BossState, GameState, GroundItem } from '../src/core/GameState';
import { manhattan, samePosition, type Position } from '../src/core/geometry';
import { createEnemy, type Enemy } from '../src/entities/Enemy';
import type { ItemId } from '../src/data/items';
import { WEAPON_DEFS } from '../src/data/weapons';
import type { Room } from '../src/world/GameMap';
import { arena, corridor } from './helpers/arena';
import { carrying, withPlayer } from './helpers/loadout';
import {
  HEAL_BELOW_PERCENT,
  OXYGEN_BELOW,
  attackTarget,
  bossDodgeAction,
  decide,
  equipAction,
  exitTile,
  goalOf,
  guardianStanceAction,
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

/** An open 11x5 room; the player starts at (5, 3) unless a test moves them. */
const openRoom = (): GameState =>
  arena(
    ['#############', '#...........#', '#...........#', '#...........#', '#...........#', '#...........#', '#############'],
    { player: { x: 5, y: 3 }, enemies: [] },
  );

function addEnemy(state: GameState, enemy: Enemy): GameState {
  return { ...state, enemies: [...state.enemies, enemy], nextEnemyId: Math.max(state.nextEnemyId, enemy.id + 1) };
}

function withBoss(state: GameState, position: Position, bossPatch: Partial<BossState> = {}, enemyPatch: Partial<Enemy> = {}): GameState {
  const boss: Enemy = { ...createEnemy('overseer', state.nextEnemyId, position), ...enemyPatch };
  return {
    ...addEnemy(state, boss),
    bossEncounter: 'spawned',
    boss: { enemyId: boss.id, phase: 1, telegraph: null, summonTimer: 0, overloadTimer: 0, dormant: false, ...bossPatch },
  };
}

const crossAround = (center: Position): Position[] => [
  center,
  { x: center.x, y: center.y - 1 },
  { x: center.x, y: center.y + 1 },
  { x: center.x - 1, y: center.y },
  { x: center.x + 1, y: center.y },
];

describe('Phase 4: Guardian and Boss strategy (plan 9.1)', () => {
  it('every bot heads for the boss before the locked exit; the Fighter clears ordinary enemies first', () => {
    const withRobot = addEnemy(openRoom(), createEnemy('robot', 1, { x: 3, y: 3 }));
    const state = withBoss(withRobot, { x: 9, y: 3 }, { dormant: true });
    expect(goalOf(state, 'explorer')).toEqual({ x: 9, y: 3 });
    expect(goalOf(state, 'looter')).toEqual({ x: 9, y: 3 });
    expect(goalOf(state, 'fighter')).toEqual({ x: 3, y: 3 });
    const cleared = { ...state, enemies: state.enemies.filter((enemy) => enemy.kind === 'overseer') };
    expect(goalOf(cleared, 'fighter')).toEqual({ x: 9, y: 3 });
  });

  it('phase 2: summons are hit first, and the boss is not hit while a summon lives out of reach', () => {
    const rifle = withPlayer(openRoom(), { equipment: { weapon: 'assault-rifle' }, attacksLeft: 2 });
    const boss = withBoss(rifle, { x: 8, y: 3 }, { phase: 2 });
    const summon: Enemy = { ...createEnemy('drone', boss.nextEnemyId, { x: 7, y: 3 }), summoned: true };
    expect(attackTarget(addEnemy(boss, summon), 'fighter')?.id).toBe(summon.id);

    const farSummon: Enemy = { ...createEnemy('drone', boss.nextEnemyId, { x: 11, y: 3 }), summoned: true };
    const far = addEnemy(withBoss(rifle, { x: 7, y: 3 }, { phase: 2 }), farSummon);
    expect(attackTarget(far, 'fighter')).toBeNull();
    expect(decide(far, 'fighter')).toEqual({ type: 'move', direction: 'right' });
  });

  it('phase 1: a locked bot leaves the cross in two steps, then attacks', () => {
    const rifle = withPlayer(openRoom(), { equipment: { weapon: 'assault-rifle' }, attacksLeft: 2 });
    const locked = crossAround({ x: 5, y: 3 });
    let state = withBoss(rifle, { x: 9, y: 3 }, { telegraph: locked });
    expect(bossDodgeAction(state)?.type).toBe('move');
    // Dodge first at the start of the turn; an attack may be interleaved once in reach, but the
    // bot must end the turn outside the locked cross.
    for (let i = 0; i < 6 && bossDodgeAction(state) !== null; i++) {
      state = applyAction(state, decide(state, 'fighter'));
    }
    expect(locked.some((tile) => samePosition(tile, state.player.position))).toBe(false);
  });

  it('phase 3: at overload countdown 1 the bot retreats out of the blast', () => {
    const rifle = withPlayer(openRoom(), { equipment: { weapon: 'assault-rifle' }, attacksLeft: 2 });
    let state = withBoss(rifle, { x: 9, y: 3 }, { phase: 3, overloadTimer: 1 }, { hp: 27, defense: 0 });
    for (let i = 0; i < 8 && bossDodgeAction(state) !== null; i++) {
      state = applyAction(state, decide(state, 'fighter'));
    }
    expect(manhattan(state.player.position, { x: 9, y: 3 })).toBeGreaterThanOrEqual(7);
  });

  it('phase 3: a ranged bot does not stand next to the boss eating the melee hit', () => {
    const rifle = withPlayer(openRoom(), {
      position: { x: 8, y: 3 },
      equipment: { weapon: 'assault-rifle' },
      attacksLeft: 2,
    });
    const state = withBoss(rifle, { x: 9, y: 3 }, { phase: 3, overloadTimer: 4 }, { hp: 27, defense: 0 });
    const action = decide(state, 'fighter');
    expect(action.type).toBe('move');
    const moved = applyAction(state, action);
    expect(manhattan(moved.player.position, { x: 9, y: 3 })).toBeGreaterThanOrEqual(2);
  });

  it('a Guardian in its defensive stance is not attacked for 1; the Fighter repositions and waits', () => {
    const rifle = withPlayer(openRoom(), { equipment: { weapon: 'assault-rifle' }, attacksLeft: 2 });
    const guardian: Enemy = {
      ...createEnemy('guardian', rifle.nextEnemyId, { x: 6, y: 3 }),
      aiState: 'chase',
      lastSeen: { x: 5, y: 3 },
      guard: { actions: 0, active: true },
    };
    let state = addEnemy(rifle, guardian);
    expect(attackTarget(state, 'fighter')).toBeNull();
    expect(guardianStanceAction(state, 'fighter')?.type).toBe('move');
    for (let i = 0; i < 6; i++) {
      const action = decide(state, 'fighter');
      expect(action.type).not.toBe('attack');
      if (action.type === 'endTurn') break;
      state = applyAction(state, action);
    }
    expect(manhattan(state.player.position, guardian.position)).toBeGreaterThanOrEqual(2);

    const nearlyDead = addEnemy(rifle, { ...guardian, hp: 1 });
    expect(attackTarget(nearlyDead, 'fighter')?.id).toBe(guardian.id);
  });

  it('the Explorer runs past a chasing Guardian toward the boss instead of punching it', () => {
    const guardian: Enemy = {
      ...createEnemy('guardian', 1, { x: 6, y: 3 }),
      aiState: 'chase',
      lastSeen: { x: 5, y: 3 },
    };
    const state = withBoss(addEnemy(openRoom(), guardian), { x: 9, y: 3 }, { dormant: true });
    expect(decide(state, 'explorer').type).toBe('move');
  });

  it('a Railgun without the energy to fire is unequipped instead of attacked with', () => {
    const state = withPlayer(
      arena(corridor(8), { player: { x: 2, y: 1 }, enemies: [{ kind: 'robot', position: { x: 5, y: 1 } }] }),
      { equipment: { weapon: 'railgun' }, stats: { energy: WEAPON_DEFS.railgun.energyCost - 1 } },
    );
    expect(decide(state, 'fighter')).toEqual({ type: 'unequip', slot: 'weapon' });
  });

  it('Emergency Repair is the fallback heal when no Medkit is carried', () => {
    const hurt = withPlayer(quiet(), {
      stats: { hp: 10, maxHp: 30, energy: 10 },
      skills: [{ id: 'emergency-repair', level: 1 }],
    });
    expect(survivalAction(hurt)).toEqual({ type: 'useSkill', skill: 'emergency-repair' });
  });

  it('an Energy Cell refills a Railgun before it runs dry, and a Rebreather covers low oxygen', () => {
    const railgun = carrying(withPlayer(quiet(), { equipment: { weapon: 'railgun' }, stats: { energy: 2 } }), ['energy-cell']);
    expect(survivalAction(railgun)).toEqual({ type: 'useItem', item: 'energy-cell' });
    const lowOxygen = carrying(withPlayer(quiet(), { stats: { oxygen: OXYGEN_BELOW - 1 } }), ['rebreather']);
    expect(survivalAction(lowOxygen)).toEqual({ type: 'useItem', item: 'rebreather' });
  });

  it('a Railgun with no energy and no refill is unequipped for bare hands', () => {
    const dry = withPlayer(quiet(), { equipment: { weapon: 'railgun' }, stats: { energy: 2 } });
    expect(equipAction(dry)).toEqual({ type: 'unequip', slot: 'weapon' });
    const refillable = carrying(dry, ['energy-cell']);
    expect(equipAction(refillable)).toBeNull();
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
