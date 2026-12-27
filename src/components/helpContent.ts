import { OXYGEN_DRAIN_PER_TURN, SUFFOCATION_DAMAGE } from '../data/balance';
import { ENEMY_KINDS, enemyDef, SPECIAL_ENEMY_KINDS } from '../data/enemies';
import { BASE_PLAYER_STATS, ITEM_USES_PER_TURN } from '../entities/Player';
import { COLORS, ENEMY_COLOR, ENEMY_LETTER, ROOM_TINT } from '../rendering/MapRenderer';

export interface RoomLegend {
  name: string;
  /** What the tint looks like, in words; the map has no such constant. */
  colourName: string;
  colour: string;
}

export const ROOM_LEGEND: Readonly<Record<'supply' | 'event' | 'enemy' | 'boss', RoomLegend>> = {
  supply: { name: '補給房', colourName: '綠色', colour: ROOM_TINT.supply },
  event: { name: '事件房', colourName: '紫色', colour: ROOM_TINT.event },
  enemy: { name: '敵人房', colourName: '褐色', colour: ROOM_TINT.enemy },
  boss: { name: 'Boss 房', colourName: '暗紅色', colour: ROOM_TINT.boss },
};

export interface LegendEntry {
  label: string;
  colour: string;
  shape: 'dot' | 'room' | 'exit' | 'letter';
  /** Only for the shape 'letter'. */
  letter?: string;
}

export const LEGEND: readonly LegendEntry[] = [
  { label: '你（青色圓點）', colour: COLORS.player, shape: 'dot' },
  ...Object.values(ROOM_LEGEND).map((room): LegendEntry => ({ label: `${room.name}（${room.colourName}）`, colour: room.colour, shape: 'room' })),
  { label: '出口：鎖住時（紅色）', colour: COLORS.exitLocked, shape: 'exit' },
  { label: '出口：打開後（藍綠色）', colour: COLORS.exit, shape: 'exit' },
  ...[...ENEMY_KINDS, ...SPECIAL_ENEMY_KINDS].map(
    (kind): LegendEntry => ({ label: enemyDef(kind).name, colour: ENEMY_COLOR[kind], shape: 'letter', letter: ENEMY_LETTER[kind] }),
  ),
];

export interface HelpPage {
  title: string;
  /** The main point, in order. */
  steps: readonly string[];
  notes: readonly string[];
  legend?: readonly LegendEntry[];
}

export const HELP_PAGES: readonly HelpPage[] = [
  {
    title: '目標',
    steps: [`打倒 Boss ${enemyDef('overseer').name}。`, 'Boss 倒下後，出口才會打開。', '走到出口，就逃生成功。'],
    notes: ['血量歸零，這一局就失敗。'],
  },
  {
    title: '一回合怎麼走',
    steps: [
      `移動：按方向鍵或 WASD，基本 ${BASE_PLAYER_STATS.movement} 格。`,
      '攻擊：敵人在射程內時，按 F。',
      '結束回合：按空白鍵，換敵人行動。',
    ],
    notes: [
      '走路不耗氧。',
      `結束回合通常扣 ${OXYGEN_DRAIN_PER_TURN} 點氧氣。`,
      `氧氣歸零後，每回合扣 ${SUFFOCATION_DAMAGE} 點血。`,
      '踩到物品會自動撿起。',
      `在背包按「裝備」或「使用」，每回合共 ${ITEM_USES_PER_TURN} 次。`,
    ],
  },
  { title: '地圖圖例', steps: [], notes: [], legend: LEGEND },
];
