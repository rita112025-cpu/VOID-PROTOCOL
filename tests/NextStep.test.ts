import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { LOW_HP_PERCENT, nextStep, type NextStepId } from '../src/components/nextStep';
import { NextStepHint } from '../src/components/NextStepHint';
import { LOW_OXYGEN_PERCENT } from '../src/components/playerView';
import { applyAction, startRun } from '../src/core/GameEngine';
import type { GameState } from '../src/core/GameState';
import type { Position } from '../src/core/geometry';
import { enemyDef } from '../src/data/enemies';
import { itemName } from '../src/data/items';
import { getRoom, getTile, roomAt, roomCenter } from '../src/world/GameMap';
import { carrying, withPlayer, type PlayerPatch } from './helpers/loadout';

/** A real run whose ordinary enemies are gone, so only what a test adds matters. */
const quiet = (): GameState => {
  const run = startRun('next-step');
  return { ...run, enemies: run.enemies.filter((enemy) => enemy.kind === 'overseer') };
};
const overseer = (state: GameState) => state.enemies.find((enemy) => enemy.kind === 'overseer')!;
const id = (state: GameState): NextStepId | null => nextStep(state)?.id ?? null;
const armed: PlayerPatch = { equipment: { weapon: 'energy-blade' } };

/** A free tile of the boss room at exactly this distance from the boss. */
function bossTile(state: GameState, distance: number): Position {
  const room = getRoom(state.map, state.map.bossRoomId);
  const boss = overseer(state).position;
  for (let y = room.y; y < room.y + room.h; y++) {
    for (let x = room.x; x < room.x + room.w; x++) {
      if (getTile(state.map, { x, y }) === 'floor' && Math.abs(x - boss.x) + Math.abs(y - boss.y) === distance) return { x, y };
    }
  }
  throw new Error(`no tile at distance ${distance}`);
}

/** In the boss room, armed, boss awake. */
function fight(distance: number, patch: PlayerPatch = {}, boss: Partial<NonNullable<GameState['boss']>> = {}): GameState {
  const state = quiet();
  return withPlayer({ ...state, turn: 9, boss: { ...state.boss!, dormant: false, ...boss } }, { ...armed, position: bossTile(state, distance), ...patch });
}
const locked = (patch: PlayerPatch = {}): GameState => {
  const state = fight(3, patch);
  return { ...state, boss: { ...state.boss!, telegraph: [state.player.position] } };
};

describe('nextStep: every hint', () => {
  it('starts with moving, and stops saying so after the first step', () => {
    const state = quiet();
    expect(nextStep(state)).toEqual({ id: 'move', text: '按方向鍵移動。' });
    const moved = (['up', 'down', 'left', 'right'] as const).map((direction) => applyAction(state, { type: 'move', direction })).find((s) => s.player.movesLeft < state.player.movesLeft)!;
    expect(id(moved)).toBe('find-weapon');
  });

  it('no moves left: end the turn', () => {
    expect(nextStep(withPlayer(quiet(), { movesLeft: 0 }))).toEqual({ id: 'end-turn', text: '移動力用完，按空白鍵結束回合。' });
  });

  it('an enemy in reach: attack, by its name, only while the engine allows it', () => {
    const state = fight(1);
    expect(nextStep(state)).toEqual({ id: 'attack', text: `${enemyDef('overseer').name} 在射程內，按 F 攻擊。` });
    expect(id(withPlayer(state, { attacksLeft: 0 }))).toBe('attack-used');
    expect(id(withPlayer(state, { equipment: { weapon: 'railgun' }, stats: { energy: 0 } }))).not.toBe('attack');
  });

  it('no weapon: the green supply room, as long as one lies there', () => {
    const state = { ...quiet(), turn: 2 };
    expect(nextStep(state)).toEqual({ id: 'find-weapon', text: '還沒有武器，先找綠色補給房。' });
    expect(id({ ...state, groundItems: [] })).toBe('go-to-boss');
    expect(id(withPlayer(state, armed))).toBe('go-to-boss');
  });

  it('that promise holds: every new run has a weapon in a supply room', () => {
    for (let seed = 1; seed <= 100; seed++) {
      const run = startRun(String(seed));
      expect(id({ ...run, turn: 2, enemies: [] }), `seed ${seed}`).toBe('find-weapon');
      expect(run.groundItems.some(({ position }) => roomAt(run.map, position)?.type === 'supply')).toBe(true);
    }
  });

  it('carried but not worn: equip, unless the slot is taken or the item action is spent', () => {
    const state = carrying({ ...quiet(), turn: 2 }, ['assault-rifle']);
    expect(nextStep(state)).toEqual({ id: 'equip', text: `背包有 ${itemName('assault-rifle')}，按「裝備」。`, item: 'assault-rifle' });
    expect(id(withPlayer(state, armed))).toBe('go-to-boss');
    expect(id(withPlayer(state, { itemUsesLeft: 0 }))).toBe('go-to-boss');
  });

  it(`HP at ${LOW_HP_PERCENT}% or less with a Medkit: use it`, () => {
    const state = carrying({ ...quiet(), turn: 2 }, ['medkit']);
    const at = (hp: number): GameState => withPlayer(state, { ...armed, stats: { hp, maxHp: 30 } });
    expect(nextStep(at(15))).toEqual({ id: 'heal', text: `血量偏低，使用 ${itemName('medkit')}。`, item: 'medkit' });
    expect(id(at(16))).toBe('go-to-boss');
    expect(id(withPlayer(at(15), { inventory: [] }))).toBe('go-to-boss');
    expect(id(withPlayer(at(15), { itemUsesLeft: 0 }))).toBe('go-to-boss');
  });

  it(`oxygen at ${LOW_OXYGEN_PERCENT}% or less with a canister: use it`, () => {
    const state = carrying({ ...quiet(), turn: 2 }, ['oxygen-canister']);
    const at = (oxygen: number): GameState => withPlayer(state, { ...armed, stats: { oxygen, maxOxygen: 60 } });
    expect(nextStep(at(15))).toEqual({ id: 'oxygen', text: `氧氣偏低，使用 ${itemName('oxygen-canister')}。`, item: 'oxygen-canister' });
    expect(id(at(16))).toBe('go-to-boss');
    expect(id(withPlayer(at(15), { inventory: [] }))).toBe('go-to-boss');
  });

  it('entering the boss room explains the red tiles until the boss wakes', () => {
    expect(nextStep(fight(3, {}, { dormant: true }))).toEqual({ id: 'boss-room', text: 'Boss 房：出現紅格就要離開。' });
    expect(id(fight(3))).toBe('approach-boss');
  });

  it('on a locked tile: leave before ending the turn; off it: no warning', () => {
    const state = locked();
    expect(nextStep(state)).toEqual({ id: 'leave-lock', text: '結束回合前，離開所有紅格。' });
    expect(id({ ...state, boss: { ...state.boss!, telegraph: [{ x: 0, y: 0 }] } })).toBe('approach-boss');
  });

  it('the lock warning is right: the boss really hits whoever ends the turn on the lock, and misses who left it', () => {
    const start = applyAction(fight(3), { type: 'endTurn' });
    expect(id(start)).toBe('leave-lock');
    expect(applyAction(start, { type: 'endTurn' }).player.stats.hp).toBeLessThan(start.player.stats.hp);
    const lock = start.boss!.telegraph!;
    const room = getRoom(start.map, start.map.bossRoomId);
    const boss = overseer(start).position;
    const away: Position[] = [];
    for (let y = room.y; y < room.y + room.h; y++)
      for (let x = room.x; x < room.x + room.w; x++)
        if (getTile(start.map, { x, y }) === 'floor' && !(x === boss.x && y === boss.y) && !lock.some((t) => t.x === x && t.y === y)) away.push({ x, y });
    const left = withPlayer(start, { position: away[0]! });
    expect(id(left)).not.toBe('leave-lock');
    expect(applyAction(left, { type: 'endTurn' }).player.stats.hp).toBe(left.player.stats.hp);
  });

  it('phase 3, one action before the blast and inside it: get out', () => {
    expect(nextStep(fight(2, {}, { phase: 3, overloadTimer: 1 }))).toEqual({ id: 'leave-blast', text: 'Boss 要引爆了，離開標示範圍。' });
    expect(id(fight(2, {}, { phase: 3, overloadTimer: 2 }))).toBe('approach-boss');
  });

  it('boss down: walk to the exit', () => {
    const state = quiet();
    const won = withPlayer({ ...state, turn: 9, enemies: [], boss: null, bossEncounter: 'defeated', floorBossDefeated: true }, armed);
    expect(nextStep(won)).toEqual({ id: 'exit', text: 'Boss 倒下了，走到出口。' });
  });

  it('nothing else to say: go to the boss room', () => {
    expect(nextStep(withPlayer({ ...quiet(), turn: 2 }, armed))).toEqual({ id: 'go-to-boss', text: '前往暗紅色的 Boss 房。' });
  });

  it('says nothing after the end or while a dialog waits', () => {
    const state = quiet();
    expect(nextStep({ ...state, status: 'lost' })).toBeNull();
    expect(nextStep({ ...state, status: 'won' })).toBeNull();
    expect(nextStep(withPlayer(state, { skillOffer: ['power-strike'] }))).toBeNull();
    expect(nextStep({ ...state, pendingEvent: { roomId: 1, kind: 'supply-crate' } })).toBeNull();
  });
});

describe('nextStep: the order when several match', () => {
  const kit: PlayerPatch = {
    stats: { hp: 5, oxygen: 5 },
    equipment: { weapon: null },
    inventory: [{ item: 'medkit', count: 1 }, { item: 'oxygen-canister', count: 1 }, { item: 'assault-rifle', count: 1 }],
  };

  it('danger, then healing, then oxygen, then attack, equip and end of turn', () => {
    // Next to the boss, everything matches at once; each line takes the top reason away.
    const close = fight(1, kit);
    const onLock: GameState = { ...close, boss: { ...close.boss!, telegraph: [close.player.position] } };
    expect(id(onLock)).toBe('leave-lock');
    expect(id(close)).toBe('heal');
    const healed = withPlayer(close, { stats: { hp: 30 } });
    expect(id(healed)).toBe('oxygen');
    const breathing = withPlayer(healed, { stats: { oxygen: 60 } });
    expect(id({ ...breathing, boss: { ...breathing.boss!, dormant: true } })).toBe('boss-room');
    expect(id(breathing)).toBe('attack');
    const spent = withPlayer(breathing, { attacksLeft: 0 });
    expect(id(spent)).toBe('equip');
    const worn = withPlayer(spent, { inventory: [], ...armed });
    expect(id(withPlayer(worn, { movesLeft: 0 }))).toBe('end-turn');
    expect(id(worn)).toBe('attack-used');
  });

  it('a blast also comes before healing', () => {
    expect(id(fight(1, kit, { phase: 3, overloadTimer: 1 }))).toBe('leave-blast');
  });

  it('a warning that cannot be followed gives way: no moves left on the lock', () => {
    expect(id(locked({ movesLeft: 0 }))).toBe('end-turn');
  });

  it('no moves left comes before the exit', () => {
    const state = { ...quiet(), turn: 9, enemies: [], boss: null, bossEncounter: 'defeated' as const, floorBossDefeated: true };
    expect(id(withPlayer(state, { ...armed, movesLeft: 0 }))).toBe('end-turn');
  });

  it('never changes the state it looks at', () => {
    const state = fight(1, kit);
    const before = structuredClone(state);
    nextStep(state);
    expect(state).toEqual(before);
  });
});

describe('NextStepHint', () => {
  it('shows the one line and a way to turn it off', () => {
    const html = renderToStaticMarkup(createElement(NextStepHint, { step: nextStep(quiet())!, onHide: () => {} }));
    expect(html).toContain('下一步');
    expect(html).toContain('按方向鍵移動。');
    expect(html).toContain('關閉');
  });

  it('the start room is where a run begins, so the first hint is always about moving', () => {
    const run = startRun('next-step');
    expect(run.player.position).toEqual(roomCenter(getRoom(run.map, run.map.startRoomId)));
  });
});
