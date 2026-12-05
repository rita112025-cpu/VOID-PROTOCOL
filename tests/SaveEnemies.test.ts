import { describe, expect, it } from 'vitest';
import type { GameState } from '../src/core/GameState';
import { SEARCH_TURNS } from '../src/data/enemies';
import type { Enemy } from '../src/entities/Enemy';
import { ATTACKS_PER_TURN } from '../src/entities/Player';
import { ENEMY_LIMITS, MAX_ENEMY_ID, validateGameState } from '../src/systems/SaveSchema';
import { SAVE_VERSION, createSaveSystem, parseSave, slotKey, type StorageLike } from '../src/systems/SaveSystem';
import { findTile, stateWithEnemies } from './helpers/enemyStates';

/** Builds the JSON text of a v2 save whose state is the valid base state after `mutate`. */
function saveText(mutate: (state: GameState, enemies: Enemy[]) => void): string {
  const state = structuredClone(stateWithEnemies('enemy-schema', 3));
  mutate(state, state.enemies);
  return JSON.stringify({ version: SAVE_VERSION, savedAt: 1, state });
}

type Unsafe = Record<string, unknown>;
const as = (value: unknown): Unsafe => value as Unsafe;

const wall = (s: GameState) => findTile(s.map, 'wall');
const exitTile = (s: GameState) => findTile(s.map, 'exit');

/** Each case breaks exactly one thing; every one must be reported as corrupt. */
const CORRUPT: Array<[string, (state: GameState, enemies: Enemy[]) => void]> = [
  ['enemies is not an array', (s) => void (as(s).enemies = {})],
  ['enemies is missing', (s) => void delete as(s).enemies],
  ['an enemy is null', (_s, e) => void (as(e)[0] = null)],
  ['an enemy position has no x', (_s, e) => void delete as(e[0]!.position).x],
  ['an enemy x is fractional', (_s, e) => void (e[0]!.position.x += 0.5)],
  ['an enemy is out of bounds', (s, e) => void (e[0]!.position = { x: s.map.width, y: 0 })],
  ['an enemy is inside a wall', (s, e) => void (e[0]!.position = wall(s))],
  ['an enemy is on the exit tile', (s, e) => void (e[0]!.position = exitTile(s))],
  ['two enemies overlap', (_s, e) => void (e[1]!.position = { ...e[0]!.position })],
  ['an enemy overlaps the player', (s, e) => void (e[0]!.position = { ...s.player.position })],
  ['an enemy id is duplicated', (_s, e) => void (e[1]!.id = e[0]!.id)],
  ['enemy ids are not ascending', (_s, e) => void ([e[0]!.id, e[1]!.id] = [e[1]!.id, e[0]!.id])],
  ['an enemy id is 0', (_s, e) => void (e[0]!.id = 0)],
  ['nextEnemyId equals the highest id', (s, e) => void (s.nextEnemyId = e[e.length - 1]!.id)],
  ['nextEnemyId is below the highest id', (s) => void (s.nextEnemyId = 1)],
  ['nextEnemyId is 0', (s) => void (s.nextEnemyId = 0)],
  ['nextEnemyId is missing', (s) => void delete as(s).nextEnemyId],
  ['kind is unknown', (_s, e) => void (as(e[0]).kind = 'boss')],
  ['aiState is unknown', (_s, e) => void (as(e[0]).aiState = 'flee')],
  ['senseMode is unknown', (_s, e) => void (as(e[0]).senseMode = 'radar')],
  ['hp is 0 (dead enemies must not stay in the list)', (_s, e) => void (e[0]!.hp = 0)],
  ['hp is fractional', (_s, e) => void (e[0]!.hp = 1.5)],
  ['hp exceeds maxHp', (_s, e) => void (e[0]!.hp = e[0]!.maxHp + 1)],
  ['lastSeen field is absent while chasing', (_s, e) => void ((e[0]!.aiState = 'chase'), delete as(e[0]).lastSeen)],
  ['lastSeen field is absent even while idle', (_s, e) => void ((e[0]!.aiState = 'idle'), delete as(e[0]).lastSeen)],
  ['an enemy id is above the maximum', (s, e) => void ((e[0]!.id = MAX_ENEMY_ID + 1), (s.nextEnemyId = MAX_ENEMY_ID + 2))],
  ['nextEnemyId is above the maximum', (s) => void (s.nextEnemyId = MAX_ENEMY_ID + 2)],
  ['nextEnemyId is Number.MAX_SAFE_INTEGER', (s) => void (s.nextEnemyId = Number.MAX_SAFE_INTEGER)],
  ['nextEnemyId is fractional', (s) => void (s.nextEnemyId = 4.5)],
  ['lastSeen is null while chasing', (_s, e) => void ((e[0]!.aiState = 'chase'), (e[0]!.lastSeen = null))],
  ['lastSeen is null while searching', (_s, e) => void ((e[0]!.aiState = 'search'), (e[0]!.lastSeen = null))],
  ['lastSeen is inside a wall', (s, e) => void ((e[0]!.aiState = 'chase'), (e[0]!.lastSeen = wall(s)))],
  ['lastSeen is out of bounds', (s, e) => void ((e[0]!.aiState = 'chase'), (e[0]!.lastSeen = { x: -1, y: s.map.height }))],
  ['cooldownLeft is negative', (_s, e) => void (e[0]!.cooldownLeft = -1)],
  ['cooldownLeft exceeds cooldown', (_s, e) => void (e[0]!.cooldownLeft = e[0]!.cooldown + 1)],
  ['searchTurnsLeft is negative', (_s, e) => void (e[0]!.searchTurnsLeft = -1)],
  ['searchTurnsLeft exceeds SEARCH_TURNS', (_s, e) => void (e[0]!.searchTurnsLeft = SEARCH_TURNS + 1)],
  ['player.attacksLeft is negative', (s) => void (s.player.attacksLeft = -1)],
  ['player.attacksLeft exceeds the allowance', (s) => void (s.player.attacksLeft = ATTACKS_PER_TURN + 1)],
  ['player.attacksLeft is fractional', (s) => void (s.player.attacksLeft = 0.5)],
  ['player.attacksLeft is missing', (s) => void delete as(s.player).attacksLeft],
];

// Numeric fields with an inclusive range: min and max are valid, one outside either end is corrupt.
const RANGED = ['maxHp', 'attack', 'defense', 'speed', 'range', 'senseRange', 'cooldown'] as const;

function setField(enemy: Enemy, key: (typeof RANGED)[number], value: number): void {
  enemy[key] = value;
  if (key === 'maxHp') enemy.hp = Math.min(enemy.hp, value);
  if (key === 'cooldown') enemy.cooldownLeft = Math.min(enemy.cooldownLeft, value);
}

const BOUNDARY_FAIL: Array<[string, (state: GameState, enemies: Enemy[]) => void]> = RANGED.flatMap((key) => {
  const { min, max } = ENEMY_LIMITS[key];
  const cases: Array<[string, (state: GameState, enemies: Enemy[]) => void]> = [
    [`${key} = ${max + 1} (above max)`, (_s, e) => setField(e[0]!, key, max + 1)],
  ];
  // maxHp below its minimum of 1 would also break hp, which is covered by the hp cases.
  cases.push([`${key} = ${min - 1} (below min)`, (_s, e) => void (e[0]![key] = min - 1)]);
  return cases;
});

const BOUNDARY_PASS: Array<[string, (state: GameState, enemies: Enemy[]) => void]> = RANGED.flatMap((key) => {
  const { min, max } = ENEMY_LIMITS[key];
  return [
    [`${key} = ${min} (minimum)`, (_s: GameState, e: Enemy[]) => setField(e[0]!, key, min)],
    [`${key} = ${max} (maximum)`, (_s: GameState, e: Enemy[]) => setField(e[0]!, key, max)],
  ] as Array<[string, (state: GameState, enemies: Enemy[]) => void]>;
});

const VALID: Array<[string, (state: GameState, enemies: Enemy[]) => void]> = [
  ['an untouched state with three enemies', () => undefined],
  ['no enemies and nextEnemyId 1', (s) => void ((s.enemies = []), (s.nextEnemyId = 1))],
  ['hp = 1 (minimum)', (_s, e) => void (e[0]!.hp = 1)],
  ['hp = maxHp', (_s, e) => void (e[0]!.hp = e[0]!.maxHp)],
  ['cooldownLeft = cooldown', (_s, e) => void (e[0]!.cooldownLeft = e[0]!.cooldown)],
  ['searchTurnsLeft = 0', (_s, e) => void (e[0]!.searchTurnsLeft = 0)],
  ['searchTurnsLeft = SEARCH_TURNS', (_s, e) => void (e[0]!.searchTurnsLeft = SEARCH_TURNS)],
  ['idle with lastSeen null', (_s, e) => void ((e[0]!.aiState = 'idle'), (e[0]!.lastSeen = null))],
  ['idle that still remembers a lastSeen', (s, e) => void ((e[0]!.aiState = 'idle'), (e[0]!.lastSeen = { ...s.player.position }))],
  ['chase with a lastSeen', (s, e) => void ((e[0]!.aiState = 'chase'), (e[0]!.lastSeen = { ...s.player.position }))],
  ['search with a lastSeen', (s, e) => void ((e[0]!.aiState = 'search'), (e[0]!.lastSeen = { ...s.player.position }))],
  ['lastSeen on the exit tile (the player may stand there)', (s, e) => void ((e[0]!.aiState = 'chase'), (e[0]!.lastSeen = exitTile(s)))],
  ['player.attacksLeft = 0', (s) => void (s.player.attacksLeft = 0)],
  ['player.attacksLeft = the full allowance', (s) => void (s.player.attacksLeft = ATTACKS_PER_TURN)],
  ['nextEnemyId far above the highest id', (s) => void (s.nextEnemyId = 1000)],
  ['highest enemy id = MAX_ENEMY_ID with nextEnemyId one above', (s, e) => void ((e[e.length - 1]!.id = MAX_ENEMY_ID), (s.nextEnemyId = MAX_ENEMY_ID + 1))],
  ...BOUNDARY_PASS,
];

const ALL_CORRUPT = [...CORRUPT, ...BOUNDARY_FAIL];

function memoryStorage(): StorageLike & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) };
}

describe('save validation of enemies and attacksLeft', () => {
  // The boundary cases above are generated from ENEMY_LIMITS, so they would follow the
  // constant if it changed. Pinning the literal numbers makes any change a deliberate edit here.
  it('pins the documented limits', () => {
    expect(ENEMY_LIMITS).toEqual({
      maxHp: { min: 1, max: 9999 },
      attack: { min: 0, max: 999 },
      defense: { min: 0, max: 999 },
      speed: { min: 1, max: 20 },
      range: { min: 1, max: 20 },
      senseRange: { min: 1, max: 200 },
      cooldown: { min: 0, max: 50 },
    });
    expect(MAX_ENEMY_ID).toBe(1_000_000);
    expect(SEARCH_TURNS).toBe(3);
    expect(ATTACKS_PER_TURN).toBe(1);
  });

  it('the base state used by these tests is itself valid', () => {
    expect(validateGameState(JSON.parse(saveText(() => undefined)).state)).toBeNull();
  });

  it.each(ALL_CORRUPT)('rejects: %s', (_name, mutate) => {
    const parsed = parseSave(saveText(mutate));
    expect(parsed.kind).toBe('corrupt');
    expect(parsed.kind === 'corrupt' && parsed.code).toBe('invalid-state');
  });

  it.each(VALID)('accepts: %s', (_name, mutate) => {
    const parsed = parseSave(saveText(mutate));
    expect(parsed.kind === 'corrupt' ? parsed.reason : 'ok').toBe('ok');
  });

  it.each(ALL_CORRUPT)('keeps the original text as a verbatim backup before overwriting: %s', (_name, mutate) => {
    const raw = saveText(mutate);
    const storage = memoryStorage();
    storage.data.set(slotKey('auto'), raw);
    const saves = createSaveSystem({ storage, now: () => 42 });

    expect(saves.load('auto').kind).toBe('corrupt');
    expect(storage.data.get(slotKey('auto'))).toBe(raw);

    const result = saves.save('auto', stateWithEnemies('replacement', 1));
    expect(result.ok && result.backupReason).toBe('corrupt');
    expect(result.ok && storage.data.get(result.backupKey!)).toBe(raw);
  });
});
