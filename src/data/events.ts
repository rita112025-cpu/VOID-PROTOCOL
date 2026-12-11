/**
 * Phase 4 random events (docs/PHASE4_PLAN.md 2.2). Data only: the rules that
 * resolve a choice live in the event system. Every event has one option without
 * a cost. Numbers are starting values, tuned by the balance process.
 */

export type EventKind = 'power-failure' | 'trapped-survivor' | 'rogue-turret' | 'mystery-lab' | 'supply-crate' | 'ai-malfunction';

export const EVENT_KINDS: readonly EventKind[] = [
  'power-failure',
  'trapped-survivor',
  'rogue-turret',
  'mystery-lab',
  'supply-crate',
  'ai-malfunction',
];

export type EventOption = 'A' | 'B' | 'C';
export const EVENT_OPTIONS: readonly EventOption[] = ['A', 'B', 'C'];

export interface EventOptionDef {
  label: string;
  description: string;
}

export interface EventDef {
  title: string;
  options: Readonly<Record<EventOption, EventOptionDef>>;
}

/**
 * The numbers behind the options, in one place for the balance process. The
 * option texts below are built from them, so a retuned number never leaves a
 * stale number on screen.
 */
export const EVENT_TUNING = {
  powerFailure: { repairEnergy: 5, repairOxygen: 20, scrapDamage: 6, scrapCells: 2 },
  trappedSurvivor: { rescueXp: 10, lootCanisters: 1 },
  rogueTurret: { hackEnergy: 6, hackSuccessPercent: 70, hackXp: 15, hackFailDamage: 8, smashDamage: 5, detourOxygen: 10 },
  mysteryLab: { serumPercent: 50, serumMaxHp: 5, serumDamage: 6 },
  supplyCrate: { openItems: 2, trapPercent: 20, trapDamage: 6, carefulItems: 1 },
  aiMalfunction: { rebootEnergy: 5, shutdownXp: 8 },
} as const;

const T = EVENT_TUNING;

export const EVENT_DEFS: Readonly<Record<EventKind, EventDef>> = {
  'power-failure': {
    title: '緊急能源故障',
    options: {
      A: { label: '修復', description: `花 ${T.powerFailure.repairEnergy} 能源，氧氣 +${T.powerFailure.repairOxygen}。` },
      B: { label: '強行拆除', description: `受到 ${T.powerFailure.scrapDamage} 傷害（無視防禦），獲得 ${T.powerFailure.scrapCells} 個能源電池。` },
      C: { label: '放棄', description: '沒有效果。' },
    },
  },
  'trapped-survivor': {
    title: '受困倖存者',
    options: {
      A: { label: '救援', description: `用掉 1 個醫療包，獲得 1 件隨機裝備，經驗 +${T.trappedSurvivor.rescueXp}。` },
      B: { label: '搜刮', description: `獲得 ${T.trappedSurvivor.lootCanisters} 個氧氣罐，沒有經驗。` },
      C: { label: '離開', description: '沒有效果。' },
    },
  },
  'rogue-turret': {
    title: '自動砲塔失控',
    options: {
      A: {
        label: '駭入',
        description:
          `花 ${T.rogueTurret.hackEnergy} 能源；${T.rogueTurret.hackSuccessPercent}% 成功，經驗 +${T.rogueTurret.hackXp}；` +
          `${100 - T.rogueTurret.hackSuccessPercent}% 失敗，受到 ${T.rogueTurret.hackFailDamage} 傷害。`,
      },
      B: { label: '強行破壞', description: `受到 ${T.rogueTurret.smashDamage} 傷害，獲得 1 把隨機武器。` },
      C: { label: '繞道', description: `氧氣 −${T.rogueTurret.detourOxygen}。` },
    },
  },
  'mystery-lab': {
    title: '神秘實驗室',
    options: {
      A: {
        label: '注射血清',
        description:
          `${T.mysteryLab.serumPercent}% 最大 HP +${T.mysteryLab.serumMaxHp}（並回復 ${T.mysteryLab.serumMaxHp}）；` +
          `${100 - T.mysteryLab.serumPercent}% 受到 ${T.mysteryLab.serumDamage} 傷害。`,
      },
      B: { label: '搜刮', description: '獲得 1 枚隨機晶片。' },
      C: { label: '離開', description: '沒有效果。' },
    },
  },
  'supply-crate': {
    title: '廢棄補給箱',
    options: {
      A: {
        label: '直接打開',
        description: `獲得 ${T.supplyCrate.openItems} 個隨機消耗品；${T.supplyCrate.trapPercent}% 有陷阱，受到 ${T.supplyCrate.trapDamage} 傷害。`,
      },
      B: { label: '小心拆開', description: `獲得 ${T.supplyCrate.carefulItems} 個隨機消耗品，沒有陷阱。` },
      C: { label: '離開', description: '沒有效果。' },
    },
  },
  'ai-malfunction': {
    title: 'AI 系統異常',
    options: {
      A: { label: '重啟系統', description: `花 ${T.aiMalfunction.rebootEnergy} 能源，本層一般敵人回到待命，忘記玩家。` },
      B: { label: '強制關閉', description: `事件房內出現 1 隻追擊中的 Security Drone，經驗 +${T.aiMalfunction.shutdownXp}。` },
      C: { label: '不理會', description: '沒有效果。' },
    },
  },
};

export function isEventKind(kind: unknown): kind is EventKind {
  return typeof kind === 'string' && (EVENT_KINDS as readonly string[]).includes(kind);
}
