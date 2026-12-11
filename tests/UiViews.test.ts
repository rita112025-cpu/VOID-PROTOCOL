import { describe, expect, it } from 'vitest';
import { equipmentRows, inventoryRows } from '../src/components/inventoryView';
import { offerIndexForKey } from '../src/components/offerInput';
import { LOW_OXYGEN_PERCENT, activeEffects, defeatTitle, oxygenAlert, oxygenWarning, playerSummary } from '../src/components/playerView';
import { resumable } from '../src/components/resume';
import { describeLevel, offerOptions, skillRows } from '../src/components/skillView';
import { refusalOf } from '../src/components/trial';
import { applyAction, createNewGame, type GameAction } from '../src/core/GameEngine';
import { MAX_LOG_ENTRIES, type GameState } from '../src/core/GameState';
import { SKILL_DEFS } from '../src/data/skills';
import { ARMOR_DEFS, CHIP_DEFS, WEAPON_DEFS } from '../src/data/weapons';
import { groundItemMarks } from '../src/rendering/groundItemMarks';
import { parseSave } from '../src/systems/SaveSystem';
import saveV2Raw from './fixtures/save-v2.json?raw';
import { toughDuel } from './helpers/fighting';
import { carrying, withPlayer } from './helpers/loadout';

const base = (): GameState => createNewGame('ui-views');
/** What the engine writes when it refuses `action`. */
const engineSays = (state: GameState, action: GameAction) => applyAction(state, action).log.at(-1)!.message;

describe('playerSummary: the numbers in effect', () => {
  it('equals the base numbers with nothing equipped', () => {
    const s = playerSummary(base().player);
    expect(s.attack).toEqual({ value: base().player.stats.attack, base: base().player.stats.attack, bonus: 0 });
    expect(s.defense.bonus).toBe(0);
    expect(s.attacksPerTurn).toBe(1);
    expect(s.movement).toBe(base().player.stats.movement);
  });

  it('shows the equipment bonuses, the weapon\'s attacks per turn and the armor\'s movement', () => {
    const player = withPlayer(base(), { equipment: { weapon: 'assault-rifle', armor: 'heavy-armor', chip: 'damage-boost' } }).player;
    const s = playerSummary(player);
    expect(s.attack.bonus).toBe(WEAPON_DEFS['assault-rifle'].attackBonus + CHIP_DEFS['damage-boost'].attackBonus);
    expect(s.defense.bonus).toBe(ARMOR_DEFS['heavy-armor'].defenseBonus);
    expect(s.attacksPerTurn).toBe(WEAPON_DEFS['assault-rifle'].attacksPerTurn);
    expect(s.movement).toBe(Math.max(1, player.stats.movement - ARMOR_DEFS['heavy-armor'].movementPenalty));
  });
});

describe('oxygen warning', () => {
  const at = (oxygen: number, extra = {}) => withPlayer(base(), { stats: { oxygen }, ...extra }).player;
  const max = base().player.stats.maxOxygen;
  const threshold = Math.floor((max * LOW_OXYGEN_PERCENT) / 100);

  it('none above the low share, low at or below it, critical at 0', () => {
    expect(oxygenAlert(at(threshold + 1))).toBe('none');
    expect(oxygenWarning(at(threshold + 1))).toBeNull();
    expect(oxygenAlert(at(threshold))).toBe('low');
    expect(oxygenAlert(at(1))).toBe('low');
    expect(oxygenAlert(at(0))).toBe('critical');
    expect(oxygenWarning(at(0))).toContain('窒息');
  });

  it('a running Rebreather at 0 oxygen is low, not critical (it holds suffocation off)', () => {
    expect(oxygenAlert(at(0, { effects: [{ kind: 'rebreather', turnsLeft: 3 }] }))).toBe('low');
  });

  it('lists the running effects with their turns left', () => {
    expect(activeEffects(at(10, { effects: [{ kind: 'rebreather', turnsLeft: 3 }] }))).toEqual([{ label: '呼吸器', turnsLeft: 3 }]);
  });
});

describe('Game Over title by what ended the run (D16)', () => {
  it('suffocation and enemy defeats read differently', () => {
    expect(defeatTitle('suffocation')).toBe('你窒息了');
    expect(defeatTitle('enemy')).toBe('你被擊倒了');
    expect(defeatTitle(null)).toBe('你被擊倒了');
  });

  it('a death in an event has its own title (Phase 4, 13.1)', () => {
    expect(defeatTitle('event')).toBe('你在事件中喪命了');
  });
});

describe('the reason a button shows is exactly what the engine says', () => {
  const cases: Array<[string, GameState, GameAction]> = [
    ['Medkit at full HP', carrying(base(), ['medkit']), { type: 'useItem', item: 'medkit' }],
    ['item action already used', withPlayer(carrying(withPlayer(base(), { stats: { hp: 3 } }), ['medkit']), { itemUsesLeft: 0 }), { type: 'useItem', item: 'medkit' }],
    ['not enough energy for a skill', toughDuel('robot', { skills: [{ id: 'power-strike', level: 1 }], stats: { energy: 0 } }), { type: 'useSkill', skill: 'power-strike', targetId: 1 }],
    [
      'inventory full when taking something off',
      carrying(withPlayer(base(), { equipment: { chip: 'damage-boost' } }), ['plasma-pistol', 'assault-rifle', 'energy-blade', 'railgun', 'light-armor', 'heavy-armor', 'energy-shield', 'critical-chance']),
      { type: 'unequip', slot: 'chip' },
    ],
    ['a pending skill choice blocks everything', withPlayer(carrying(withPlayer(base(), { stats: { hp: 3 } }), ['medkit']), { skillOffer: ['tough-hide'], skillPicks: 1 }), { type: 'useItem', item: 'medkit' }],
  ];
  it.each(cases)('%s', (_name, state, action) => {
    expect(refusalOf(state, action)).toBe(engineSays(state, action));
  });

  it('still holds once the log is full (it keeps only the last entries, so it stops growing)', () => {
    const full = (state: GameState): GameState => ({
      ...state,
      log: Array.from({ length: MAX_LOG_ENTRIES }, (_, i) => ({ turn: 1, message: `filler ${i}` })),
    });
    for (const index of [0, 1, 4]) {
      const [name, state, action] = cases[index]!;
      const crowded = full(state);
      expect(crowded.log).toHaveLength(MAX_LOG_ENTRIES);
      expect(applyAction(crowded, action).log, name).toHaveLength(MAX_LOG_ENTRIES);
      expect(refusalOf(crowded, action), name).toBe(engineSays(crowded, action));
      expect(refusalOf(crowded, action), name).not.toBe('目前無法執行。');
    }
  });

  it('the inventory and equipment rows carry that same reason', () => {
    const full = carrying(base(), ['medkit']);
    expect(inventoryRows(full)[0]!.blockedReason).toBe(engineSays(full, { type: 'useItem', item: 'medkit' }));
    const crowded = cases[3]![1];
    const chip = equipmentRows(crowded).find((r) => r.slot === 'chip')!;
    expect(chip.blockedReason).toBe(engineSays(crowded, { type: 'unequip', slot: 'chip' }));
    const pending = cases[4]![1];
    expect(inventoryRows(pending)[0]!.blockedReason).toBe('請先選擇技能。');
  });

  it('an allowed action has no reason, and trying it changed nothing', () => {
    const hurt = carrying(withPlayer(base(), { stats: { hp: 3 } }), ['medkit']);
    const snapshot = structuredClone(hurt);
    expect(refusalOf(hurt, { type: 'useItem', item: 'medkit' })).toBeNull();
    expect(hurt).toEqual(snapshot);
  });
});

describe('inventory and equipment rows', () => {
  it('consumables offer use, equipment offers equip; counts are shown', () => {
    const rows = inventoryRows(carrying(withPlayer(base(), { stats: { hp: 3 } }), [['medkit', 3], 'railgun']));
    expect(rows.map((r) => [r.item, r.count, r.actionLabel, r.action.type, r.blockedReason])).toEqual([
      ['medkit', 3, '使用', 'useItem', null],
      ['railgun', 1, '裝備', 'equip', null],
    ]);
  });

  it('equipment rows: one per slot, empty slots without a reason', () => {
    const rows = equipmentRows(withPlayer(base(), { equipment: { weapon: 'railgun' } }));
    expect(rows.map((r) => [r.slot, r.item, r.blockedReason])).toEqual([
      ['weapon', 'railgun', null],
      ['armor', null, null],
      ['chip', null, null],
    ]);
  });
});

describe('skill rows and the level-up options', () => {
  it('active skills get an action (Power Strike at the nearest enemy in reach), passives none', () => {
    const state = toughDuel('robot', { skills: [{ id: 'power-strike', level: 2 }, { id: 'tough-hide', level: 1 }] });
    const rows = skillRows(state);
    expect(rows[0]!.action).toEqual({ type: 'useSkill', skill: 'power-strike', targetId: 1 });
    expect(rows[0]!.blockedReason).toBeNull();
    expect(rows[0]!.description).toBe(describeLevel('power-strike', 2));
    expect(rows[1]!.passive).toBe(true);
    expect(rows[1]!.action).toBeNull();
  });

  it('describes a level from the table', () => {
    const level = SKILL_DEFS['power-strike'].levels[0]!;
    expect(describeLevel('power-strike', 1)).toBe(`傷害 ×${level.effects.multiplier}，能源 ${level.energy}`);
    expect(describeLevel('power-strike', 9)).toBe('');
  });

  it('options say "learn" for a new skill and "up to level n" for a learned one', () => {
    const state = withPlayer(base(), { skills: [{ id: 'tough-hide', level: 1 }], skillOffer: ['tough-hide', 'pulse-wave'], skillPicks: 1 });
    expect(offerOptions(state).map((o) => o.title)).toEqual(['Tough Hide 升到 Lv 2', '學會 Pulse Wave']);
    expect(offerOptions(base())).toEqual([]);
  });
});

describe('number keys during a skill choice', () => {
  const key = (k: string, extra = {}) => ({ key: k, repeat: false, ctrlKey: false, metaKey: false, altKey: false, target: 'other' as const, ...extra });
  it('1..n choose, anything else does not', () => {
    expect(offerIndexForKey(key('1'), 3)).toBe(0);
    expect(offerIndexForKey(key('3'), 3)).toBe(2);
    expect(offerIndexForKey(key('4'), 3)).toBeNull();
    expect(offerIndexForKey(key('2'), 1)).toBeNull();
    for (const k of ['0', ' ', 'Enter', 'f', 'ArrowUp', 'Escape']) expect(offerIndexForKey(key(k), 3), k).toBeNull();
  });
  it('ignores held keys, modifiers and typing', () => {
    expect(offerIndexForKey(key('1', { repeat: true }), 3)).toBeNull();
    expect(offerIndexForKey(key('1', { ctrlKey: true }), 3)).toBeNull();
    expect(offerIndexForKey(key('1', { target: 'text' }), 3)).toBeNull();
  });
});

describe('which save the main menu may continue', () => {
  const ok = (state: GameState) => ({ kind: 'ok' as const, state, savedAt: 1, migratedFrom: null });
  it('only a run still being played', () => {
    const playing = base();
    expect(resumable(ok(playing))).toBe(playing);
    expect(resumable(ok({ ...playing, status: 'won' }))).toBeNull();
    expect(resumable(ok({ ...playing, status: 'lost', lostReason: 'enemy' }))).toBeNull();
    expect(resumable(ok({ ...playing, status: 'lost', lostReason: 'suffocation' }))).toBeNull();
    expect(resumable({ kind: 'empty' })).toBeNull();
    expect(resumable({ kind: 'corrupt', code: 'invalid-json', reason: 'x' })).toBeNull();
    expect(resumable({ kind: 'unavailable', reason: 'x' })).toBeNull();
  });

  it('a migrated v2 save that was lost cannot be continued; the recorded playing one can', () => {
    const playing = parseSave(saveV2Raw);
    expect(playing.kind === 'ok' && resumable({ ...playing, kind: 'ok' })).not.toBeNull();
    const lostRaw = JSON.parse(saveV2Raw);
    lostRaw.state.status = 'lost';
    lostRaw.state.player.stats.hp = 0;
    const lost = parseSave(JSON.stringify(lostRaw));
    expect(lost.kind).toBe('ok');
    expect(lost.kind === 'ok' && resumable(lost)).toBeNull();
  });

  it('a save waiting for a skill choice can be continued (the dialog appears on screen)', () => {
    const pending = withPlayer(base(), { skillOffer: ['tough-hide'], skillPicks: 1 });
    expect(resumable(ok(pending))).toBe(pending);
  });
});

describe('ground item marks', () => {
  it('one mark per tile, coloured by the item taken first, with the count', () => {
    const state: GameState = {
      ...base(),
      groundItems: [
        { id: 1, item: 'railgun', position: { x: 2, y: 2 } },
        { id: 2, item: 'medkit', position: { x: 2, y: 2 } },
        { id: 3, item: 'light-armor', position: { x: 4, y: 2 } },
        { id: 4, item: 'damage-boost', position: { x: 5, y: 2 } },
        { id: 5, item: 'energy-cell', position: { x: 6, y: 2 } },
      ],
      nextItemId: 6,
    };
    expect(groundItemMarks(state).map((m) => [m.position.x, m.category, m.count])).toEqual([
      [2, 'weapon', 2],
      [4, 'armor', 1],
      [5, 'chip', 1],
      [6, 'consumable', 1],
    ]);
    expect(groundItemMarks(base())).toEqual([]);
  });
});
