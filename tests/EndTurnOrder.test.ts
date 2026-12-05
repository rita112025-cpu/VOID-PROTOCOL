import { describe, expect, it } from 'vitest';
import { applyAction } from '../src/core/GameEngine';
import type { GameState } from '../src/core/GameState';
import { ARMOR_DEFS, WEAPON_DEFS } from '../src/data/weapons';
import { SUFFOCATION_DAMAGE } from '../src/data/balance';
import { defeatPlayer } from '../src/systems/DefeatSystem';
import { arena, corridor } from './helpers/arena';
import { expectSavable, viaJson, withPlayer } from './helpers/loadout';

const endTurn = (state: GameState): GameState => applyAction(state, { type: 'endTurn' });
const quiet = (): GameState => arena(corridor(6), { player: { x: 2, y: 1 }, enemies: [] });
/** A short corridor with an exit tile ('E') at x = 3. */
const withExit = (): GameState => arena(['#######', '#..E..#', '#######'], { player: { x: 3, y: 1 }, enemies: [] });
const robotBeside = (hp: number): GameState =>
  arena(corridor(6), { player: { x: 2, y: 1 }, hp, enemies: [{ kind: 'robot', position: { x: 1, y: 1 } }] });

describe('defeatPlayer', () => {
  it.each([
    ['enemy', '你被擊倒了……'],
    ['suffocation', '你窒息了……'],
  ] as const)('reason %s: HP 0, lost, the reason and one log line', (reason, message) => {
    const state = quiet();
    const lost = defeatPlayer(state, reason);
    expect(lost.player.stats.hp).toBe(0);
    expect(lost.status).toBe('lost');
    expect(lost.lostReason).toBe(reason);
    expect(lost.turn).toBe(state.turn);
    expect(lost.log).toHaveLength(state.log.length + 1);
    expect(lost.log.at(-1)!.message).toBe(message);
    expectSavable(lost);
    expect(viaJson(lost)).toEqual(lost);
  });

  it('does not change the state it is given', () => {
    const state = quiet();
    const snapshot = structuredClone(state);
    defeatPlayer(state, 'enemy');
    expect(state).toEqual(snapshot);
  });
});

describe('end of turn: order of events', () => {
  it('enemies act first: a player they defeat is lost to the enemy, and oxygen is not drained afterwards', () => {
    const state = withPlayer(robotBeside(1), { stats: { oxygen: 1 } });
    const lost = endTurn(state);
    expect(lost.status).toBe('lost');
    expect(lost.lostReason).toBe('enemy');
    expect(lost.player.stats.oxygen).toBe(1);
    expect(lost.turn).toBe(state.turn);
  });

  it('an enemy hit and suffocation in the same turn: the enemy is first, and a survivor still suffocates', () => {
    const state = withPlayer(robotBeside(30), { stats: { oxygen: 0 } });
    const next = endTurn(state);
    expect(next.status).toBe('playing');
    const taken = state.player.stats.hp - next.player.stats.hp;
    expect(taken).toBeGreaterThan(SUFFOCATION_DAMAGE);
    const messages = next.log.slice(state.log.length).map((e) => e.message);
    const enemyAt = messages.findIndex((m) => m.includes('攻擊你'));
    const chokeAt = messages.findIndex((m) => m.includes('缺氧'));
    expect(enemyAt).toBeGreaterThanOrEqual(0);
    expect(chokeAt).toBeGreaterThan(enemyAt);
  });

  it('a hit that leaves the player alive but suffocation finishing them is a suffocation death', () => {
    // Robot hit leaves exactly SUFFOCATION_DAMAGE HP; the oxygen-less player then dies of suffocation.
    const probe = endTurn(withPlayer(robotBeside(30), { stats: { oxygen: 100 } }));
    const hit = 30 - probe.player.stats.hp;
    const state = withPlayer(robotBeside(hit + SUFFOCATION_DAMAGE), { stats: { oxygen: 0 } });
    const lost = endTurn(state);
    expect(lost.status).toBe('lost');
    expect(lost.lostReason).toBe('suffocation');
    expect(lost.log.at(-1)!.message).toBe('你窒息了……');
  });

  it('suffocation death comes before leaving through the unlocked exit', () => {
    const onExit = withPlayer({ ...withExit(), floorBossDefeated: true }, { stats: { oxygen: 0, hp: SUFFOCATION_DAMAGE } });
    const result = endTurn(onExit);
    expect(result.status).toBe('lost');
    expect(result.lostReason).toBe('suffocation');
  });

  it('a healthy player on the unlocked exit still leaves at the end of the turn', () => {
    const onExit = { ...withExit(), floorBossDefeated: true };
    expect(endTurn(onExit).status).toBe('won');
    expect(endTurn(withExit()).status).toBe('playing'); // still locked while the boss lives
  });

  it('the new turn starts after the upkeep: turn, moves, attacks and item action are reset', () => {
    const state = withPlayer(quiet(), { movesLeft: 0, attacksLeft: 0, itemUsesLeft: 0 });
    const next = endTurn(state);
    expect(next.turn).toBe(state.turn + 1);
    expect(next.player.movesLeft).toBe(state.player.stats.movement);
    expect(next.player.attacksLeft).toBe(1);
    expect(next.player.itemUsesLeft).toBe(1);
  });
});

describe('energy regeneration', () => {
  const withChip = (energy: number, chip: 'energy-recovery' | null = 'energy-recovery'): GameState =>
    withPlayer(quiet(), { stats: { energy }, equipment: { chip } });

  it('the Energy Recovery chip restores its amount each end of turn', () => {
    expect(endTurn(withChip(5)).player.stats.energy).toBe(6);
    expect(endTurn(endTurn(withChip(5))).player.stats.energy).toBe(7);
  });

  it('never goes above the maximum', () => {
    const state = withChip(19);
    const max = state.player.stats.maxEnergy;
    expect(endTurn(state).player.stats.energy).toBe(Math.min(max, 20));
    const full = withChip(max);
    expect(endTurn(full).player.stats.energy).toBe(max);
  });

  it('without the chip energy stays where it is', () => {
    expect(endTurn(withChip(5, null)).player.stats.energy).toBe(5);
  });

  it('works together with a Railgun: shoot, end the turn, get a little back', () => {
    const cost = WEAPON_DEFS.railgun.energyCost;
    const state = arena(corridor(6), { player: { x: 2, y: 1 }, enemies: [{ kind: 'robot', position: { x: 5, y: 1 }, hp: 900, maxHp: 900 }] });
    const armed = withPlayer(state, { equipment: { weapon: 'railgun', chip: 'energy-recovery' }, stats: { energy: cost } });
    const shot = applyAction(armed, { type: 'attack', targetId: 1 });
    expect(shot.player.stats.energy).toBe(0);
    const nextTurn = endTurn(shot);
    expect(nextTurn.player.stats.energy).toBe(1);
    expectSavable(nextTurn);
  });
});

describe('energy shield and armor data', () => {
  it('the Energy Shield is the only armor with a shield (so only it can spend energy on defense)', () => {
    const shields = Object.entries(ARMOR_DEFS).filter(([, def]) => def.shieldEnergyCost > 0);
    expect(shields.map(([id]) => id)).toEqual(['energy-shield']);
  });
});
