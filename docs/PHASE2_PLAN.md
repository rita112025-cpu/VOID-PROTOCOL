# Phase 2 實作計畫：回合、敵人 AI、尋路、傷害計算

狀態：**最終稿，等待審查 session 做最後一次審查，再交使用者確認。** 第 8 節 9 項決定皆已有結論。**尚未核准實作**、套件安裝、commit、push、merge。
基準：Phase 1 已驗收（105 個測試、tsc、build 通過，見 docs/SPEC.md）。

## 0. 範圍

**納入**：玩家 HP 偏低時敵人持續追擊的規則（見 2.3）、玩家／敵人回合流程、4 種一般敵人（Security Drone、Combat Robot、Mutant、Hunter）與其 AI、視線、尋路沿用與擴充、傷害計算、玩家普通攻擊、玩家死亡（`lost`）、存檔 v2 與 v1 遷移、最小 UI（顯示敵人、攻擊輸入、敵人資訊）。

**不納入（後續階段）**：Elite Guardian、Core Overseer 與 Boss 階段（Phase 4）；裝備、技能、物品、氧氣、能源消耗、升級（Phase 3）；事件（Phase 4）；動畫與音效（Phase 5）。
**後果**：Phase 2 仍沒有 Boss，`floorBossDefeated` 不會變 true，出口仍鎖定、仍不能通關（與 Phase 1 相同，已知）。

## 1. 回合系統

### 1.1 單位與行動資源
- 玩家每回合：`movesLeft`（既有，= movement）、新增 `attacksLeft`（每回合 1）。
- 敵人每回合：最多移動 `speed` 格，並最多攻擊 1 次。

### 1.2 流程
```
玩家階段（可多次動作，順序自由）
  move(direction)      消耗 1 movesLeft
  attack(targetId)     消耗 1 attacksLeft
  endTurn              結束玩家階段
        │
        ▼  （endTurn 在同一次 reducer 內同步完成以下全部）
敵人階段：依 enemy.id 由小到大逐一行動
  每隻敵人：感知 → 決策(EnemyAI.plan) → 套用(CombatEngine.apply)
  玩家 hp ≤ 0 → status='lost'，後續敵人不再行動，階段結束
        │
        ▼
回合收尾：turn += 1；movesLeft、attacksLeft 重置
```
- 敵人階段不會被存檔切開：reducer 回傳時一定位於玩家階段，所以存檔永遠不含「敵人行動到一半」的狀態。
- 回合結束條件：**只有明確的 `endTurn`**（與 Phase 1 一致）。資源用完不自動結束。
- 無敵人時，敵人階段是空操作，行為與 Phase 1 相同。

### 1.3 無效行動規則（硬性）
無效行動**不消耗任何資源，也不推進回合**，只可能多一行 log（與 Phase 1 的撞牆、移動力為 0 一致）：
撞牆／被單位佔用的格子、`movesLeft=0` 時移動、`attacksLeft=0` 時攻擊、目標不存在或已死、目標超出玩家射程（Phase 2 為 1 格，曼哈頓距離）、`status≠playing`。
`endTurn` 永遠有效。

## 2. 敵人 AI

### 2.1 資料（`src/data/enemies.ts`，數值為暫定，平衡留待 Phase 3）

| 種類 | HP | 攻擊 | 防禦 | speed | 射程 | cooldown | senseMode | senseRange |
|---|---|---|---|---|---|---|---|---|
| Security Drone | 8 | 4 | 0 | 2 | 4（需視線） | 1 | `sight` | 7（曼哈頓） |
| Combat Robot | 16 | 5 | 2 | 3 | 1 | 0 | `sight` | 6（曼哈頓） |
| Mutant | 10 | 4 | 0 | 5 | 1 | 0 | `sight` | 8（曼哈頓） |
| Hunter | 12 | 6 | 1 | **3** | 1 | 0 | `path` | 20（步行距離） |

`senseMode` 是明確欄位，感知方式不靠 `kind` 判斷，也不用 `-1` 之類的特殊值；`senseRange` 一律是正整數。

玩家基準：HP 30、攻擊 5、防禦 1（沿用 Phase 1）。

### 2.2 感知
- **視線（LOS）**：Bresenham 直線，途中任何牆擋住即無視線。為了對稱，a→b 或 b→a 任一方向無遮擋即視為有視線。新增 `src/world/LineOfSight.ts`。
- **`senseMode: 'sight'`**（Drone、Robot、Mutant）：玩家在 `senseRange`（曼哈頓距離）內且有視線，才看到玩家。
- **`senseMode: 'path'`**（Hunter）：不需視線，玩家的**步行距離**（BFS，只把牆當障礙，不計其他單位）≤ `senseRange` 才知道位置。
  - **已確認（使用者，經審查 session 轉達）：Hunter 的 speed 降到 3，並使用 `senseMode: 'path'`、`senseRange` 20，兩者並用。** 原草案「只要可達就知道、speed 4」會讓 Hunter 永遠不失去目標，玩家無法逃離，低血量規則對它也沒有效果。
  - **逃離的算術**：玩家 movement 4、Hunter speed 3，玩家持續直線遠離時，每個完整回合雙方距離 +1。Hunter 在敵人階段開始時（玩家已移動後）量距離，所以第 n 回合量到的距離是 `D0 + n + 3`（D0 為第 1 回合玩家移動前的步行距離）。超過 20 即失去目標。例：D0 = 10 時，第 7 回合量到 20（仍在範圍內），第 8 回合量到 21，Hunter 失去目標進入 `search`。
  - 數值 20 仍是暫定，平衡留待 Phase 3。
- **受擊警覺**：玩家攻擊任何敵人後，該敵人立即進入 `chase`，`lastSeen` = 玩家當前位置（不論視線）。

### 2.3 狀態機（每隻敵人一個）
```
idle ──看到玩家──▶ chase ──失去目標──▶ search（searchTurnsLeft=3）
  ▲                  ▲                      │
  │                  └────再次看到玩家───────┤
  └────searchTurnsLeft 歸零────────────────┘
```
- `idle`：原地不動（Phase 2 沒有巡邏）。
- `chase`：朝玩家移動並攻擊。
- `search`：走向 `lastSeen`；到達後原地等待，直到倒數歸零回 `idle`。
  - **`searchTurnsLeft` 的語意（審查指出原文兩處矛盾，統一如下；這是我對規格的解讀，使用者若想要「進入 search 就倒數」請明說）**：進入 `search` 時設為 3，**走向 `lastSeen` 的途中不遞減**，敵人不會停在半路上。**進入 `search` 的那個階段不遞減**；之後每個敵人階段開始時，**若敵人已經站在 `lastSeen` 上**才 −1，減到 0 就回 `idle`（該階段不移動）。例：`lastSeen` 距離 17 步、speed 3，需要 6 個階段走到（第 6 個階段到達，仍是 3），之後 3 個階段依序 3→2→1→0，第 3 個階段起回 `idle`；`lastSeen` 在相鄰格時，進入 `search` 的階段就走到，之後 3 個階段倒數。
  - **「到達 `lastSeen`」的定義（審查指出）**：敵人站在 `lastSeen` 上；**若 `lastSeen` 是敵人不能進入的格子**（出口格；玩家可以站在出口格上，敵人不能進入），則站在與它**相鄰**的格子上即算到達。否則玩家站過出口，附近敵人會永遠走不到、倒數永遠停在 3、永遠不回 `idle`。(a2) 的「到達後原地等待」套用同一個定義。需測試（步驟 5）：`lastSeen` 是出口格，敵人走到相鄰格後開始倒數，倒數 3 個階段後回 `idle`。
  - 搜尋途中再次看到玩家，立即回 `chase`（`searchTurnsLeft` 重設，不保留）。
- **玩家 HP 對 AI 的影響**：
  - **已確認（使用者，經審查 session 轉達）**：此規則適用於**所有非 idle 的敵人**（Drone、Robot、Mutant、Hunter）：玩家 HP 偏低時，它們不進入 `search`，持續 `chase`。
  - **門檻公式（整數運算，不用浮點）**：`player.hp * 100 <= player.maxHp * 35` 為「低血量」。maxHp = 30 時，HP 10（1000 ≤ 1050）算低血量，HP 11（1100 > 1050）不算。
  - **idle 的敵人不因此被喚醒**：此規則只對原本是 `chase` 或 `search` 的敵人生效；`search` 狀態的敵人在低血量時回到 `chase`。
  - **已確認（使用者，2026-11-22，在本 session 以選項回覆）：採 (a2)**。低血量時 `lastSeen` 仍只在**看到玩家時**才更新；敵人到達 `lastSeen` 卻看不到玩家，就原地等待（維持 `chase`、不倒數、不回 `idle`），直到再次看到玩家。**低血量解除後**（例如 Phase 3 的醫療包讓玩家 HP 回升到門檻以上），這種原地等待的敵人視為剛剛失去目標：進入 `search`（`searchTurnsLeft` = 3，因為已站在 `lastSeen` 上，下一個敵人階段起依上述語意倒數），之後回 `idle`。決策差異仍然存在（玩家 HP 剛好不算低血量時進入 `search`，算低血量時維持 `chase`），但不會全圖透視。
  - 未採用的 (a1)：每回合把 `lastSeen` 更新為玩家當前位置、不論視線；會讓玩家血量低時任何出動的敵人都知道玩家在哪。
  - 原草案的 Hunter 專屬規則已刪除：該規則在原設計下對 Hunter 沒有效果。

### 2.4 每隻敵人的行動順序
1. 更新狀態（含 cooldown 判斷用的 `canAttack = cooldownLeft == 0`）。
2. 若 `canAttack` 且玩家在射程內（射程 > 1 者另需視線）→ 攻擊，不移動。
3. 否則（`chase` 或 `search`）沿路徑最多走 `speed` 格；走完後若 `canAttack` 且已在射程內 → 攻擊。
4. 收尾：若本回合攻擊過，`cooldownLeft = cooldown`；否則 `cooldownLeft = max(0, cooldownLeft - 1)`。
   例：cooldown=1 的 Drone，攻擊後下一回合不能攻擊，再下一回合可攻擊。
- Drone 不後撤、不風箏（Phase 2 不做，列為非目標）。

### 2.5 確定性
- AI 是 `(state) → 行動` 的純函式。路徑與移動的平手情況一律用固定方向順序（上、下、左、右），因此 **Phase 2 的 AI 不抽任何亂數**，`rngState` 在敵人階段不改變。
- 敵人**出生**使用獨立的種子串流 `hash(seed + ":spawn:" + floor)`，不動 run RNG，也不動地圖生成的串流。
- 若之後 AI 需要亂數（例如 Phase 4 的 Boss），必須從 `rngState` 取用並寫回，並加入相同的存讀一致性測試。
- 此決定已確認（第 8 節第 3 項）。原規格寫「敵人行動必須能使用 Seed／PRNG 重現」，解讀為「同一狀態必得同一結果」。

## 3. 尋路

- 沿用 `Pathfinding.ts` 的 BFS（4 方向、每格成本 1、固定方向順序）。**移動成本：Phase 2 所有可走格成本皆為 1**，因此 BFS 即最短路；若之後加入地形成本再改 Dijkstra。
- **障礙物**：牆，加上其他單位（敵人與玩家）所佔的格子。
- **路徑每回合重算**，不快取，所以不存在「路徑失效」：目標移動或通道被堵時，下一回合自然重算。
- **不可達目標**：
  1. 先以「單位也算障礙」找路；
  2. 若沒有，再以「只有牆是障礙」找路（通道被其他敵人暫時堵住的情況）：能走就沿該路走到下一格為空的最遠處，下一格被佔用則原地等待；
  3. 若仍沒有路（理論上不會發生，因為地圖全連通）→ 原地不動，不報錯。
- 敵人不能進入玩家所在格；移動時終點為「玩家相鄰格」。
- **敵人不能進入出口格**（避免敵人站在出口上擋住玩家）。出口格視為敵人的障礙；生成時本來就排除。
- **兩隻敵人要走向同一格**：依 id 由小到大行動，id 小的先佔用，後行動的敵人視該格為被佔用並重新規劃，格子上永遠不會有兩個單位。
- 移動中不能穿牆、不能穿過其他單位（逐格檢查，不一次傳送）。

## 4. 傷害計算（`src/combat/DamageCalculator.ts`）

```
raw    = attacker.attack - target.defense
damage = clamp(raw, MIN_DAMAGE = 1, MAX_DAMAGE = 999)
target.hp = max(0, target.hp - damage)
```
- 一定至少 1 點，不會為 0 或負數；不會一次扣出負 HP。
- Phase 2 無暴擊、無浮動，純確定性（暴擊晶片在 Phase 3，屆時使用 `rngState`）。
- 死亡判定：敵人 `hp == 0` 立即從 `enemies` 移除（格子釋放）；玩家 `hp == 0` → `status = 'lost'`。
- 擊殺經驗值：資料表保留 `xpReward`，**Phase 2 不發放**（升級屬 Phase 3，已確認，見第 8 節第 2 項）。

## 5. 資料結構

```ts
// src/entities/Enemy.ts
type EnemyKind = 'drone' | 'robot' | 'mutant' | 'hunter';
type EnemyAiState = 'idle' | 'chase' | 'search';

interface Enemy {
  id: number;                       // 穩定、唯一；決定行動順序
  kind: EnemyKind;
  position: Position;
  hp: number;  maxHp: number;
  attack: number;  defense: number;
  speed: number;  range: number;
  cooldown: number;  cooldownLeft: number;
  senseMode: 'sight' | 'path';      // 感知方式，明確欄位
  senseRange: number;               // 正整數；sight=曼哈頓距離，path=步行距離
  aiState: EnemyAiState;
  lastSeen: Position | null;
  searchTurnsLeft: number;
}

// src/core/GameState.ts 新增
enemies: Enemy[];                   // 依 id 遞增排列
nextEnemyId: number;                // 之後召喚（Phase 4）用
// PlayerState 新增
attacksLeft: number;
```
- 全部是純 JSON 資料，無 class、無 Infinity／undefined／特殊值（`senseRange` 一律為有限的正整數）。
- **`CombatState` 不另設**：Phase 2 的戰鬥狀態就是 `enemies` + 各敵人的 `aiState`；UI 的「戰鬥中」提示由「是否有 `aiState ≠ idle` 的敵人」推導，不存進狀態。
- **`Cooldown` 不另設**：即 `cooldown` / `cooldownLeft` 兩個欄位。
- 玩家射程在 Phase 2 固定為 1，常數放 `src/combat/`；Phase 3 武器接手。

### 5.1 敵人生成（`src/world/EnemySpawner.ts`）
- 只在房型為 `enemy` 的房間生成，每間 1–2 隻，種類從 drone / robot / mutant 加權抽取（robot 較多）。整層另外固定 1 隻 Hunter，放在隨機一間 enemy 房。Boss 房在 Phase 2 不放敵人。
- 位置：房內隨機地板格，不在出口格、不重疊；**與玩家起點的步行距離 ≥ 8**（避免出生即被攻擊）；若整層找不到符合的格子，放寬到 ≥ 4。
- 入口：新增 `startRun(seed, maxFloors?)` = `createNewGame` + 生成敵人。**`createNewGame` 維持「空樓層」語意**（v1 遷移後也會得到空樓層，「沒有敵人」是合法狀態），Phase 1 測試全部以它為基準，不受影響。App（`App.tsx` 唯一呼叫點）改呼叫 `startRun`，**但切換延到步驟 6（與敵人繪製、攻擊入口一起）**：畫面在步驟 4、5 還不能畫敵人也不能攻擊，現在切換玩家會遇到看不見的敵人擋路。這是對已核准計畫的順序調整（審查同意）。步驟 4 完成時 App 仍呼叫 `createNewGame`，由 `tests/StartRun.test.ts` 的原始碼檢查固定，步驟 6 切換時一併更新該測試。
- **整層門檻**：enemy 房裡只要有任何一格步行距離 ≥ 8，整層門檻就是 8；否則整層放寬成 4。「連 4 都沒有 → 不生成任何敵人」只是手繪地圖的防呆，與「每層固定 1 隻 Hunter」的決定衝突，因此必須證明它在真實地圖上**不會發生**：以 1000 個固定 seed 斷言每層 Hunter 剛好 1 隻且 `minDistance ≥ 4`；若有 seed 失敗，須再加一層退路並向使用者報告（牽涉遊戲體驗）。
- **Hunter 的 id 最大**（先放 Hunter 以保證放得進去，id 在最後才指派），所以它在敵人階段最後行動。已確認同意；需測試：每層 Hunter 的 id 是最大的。
- 步驟 5 提醒（審查）：敵人若站在房間入口格會擋住通道；步驟 5 的「通道被堵」測試必須涵蓋這種情況。
- **Hunter speed 3 對出生距離的影響**：玩家站著不動、Hunter 出生在步行距離 8 時，第 1 個敵人階段移到距離 5，第 2 個階段移到 2，第 3 個階段走 1 格到相鄰後攻擊，也就是**最早在第 3 個敵人階段受到攻擊**（speed 4 時為第 2 個階段）。放寬後的 ≥ 4 規則下（出生距離 4，走 3 格即相鄰），在**第 1 個敵人階段**就會受到攻擊；這種放寬只在整層找不到距離 ≥ 8 的格子時才會發生。Hunter 攻擊 6 − 玩家防禦 1 = 5 點，玩家 30 HP 需 6 次；玩家攻擊 5 − Hunter 防禦 1 = 4 點，Hunter 12 HP 需 3 次，所以第一次遭遇的結果仍可由玩家主導。需新增測試鎖定這個時間點。
- 防止兩個入口日後分歧的測試：`startRun(seed)` 把 `enemies` 清空、`nextEnemyId` 還原後，必須與 `createNewGame(seed)` 深度相等。

## 6. 存檔相容性

- `SAVE_VERSION` 1 → 2。新增欄位：`enemies`、`nextEnemyId`、`player.attacksLeft`。
- `MIGRATIONS[1]`（v1 → v2）：`enemies = []`、`nextEnemyId = 1`、`player.attacksLeft = 1`。**舊的進行中存檔會成為「敵人已清空的樓層」**，不會突然出現敵人（已確認，見第 8 節第 1 項）。
- `SaveSchema` 新增 `enemies` 與相關欄位驗證，每一項至少一個損壞案例（表驅動，與 `CORRUPT_CASES` 同形式），預期都是 `corrupt` 且保留原資料：
  - 座標：整數、在界內、為可走格、不是出口格、不重疊（含玩家）
  - `id`：整數、不重複、依遞增排列；`nextEnemyId` 必須大於現有最大 id
  - `hp`：整數、`0 < hp ≤ maxHp`（`hp ≤ 0` 的敵人不應留在 `enemies`）
  - `kind`、`aiState` 必須是合法值
  - `lastSeen`：`null` 或合法座標
  - `cooldownLeft`：整數、`0 ≤ cooldownLeft ≤ cooldown`
  - `speed`、`range`、`senseRange`：正整數；`senseMode`：只能是 `sight` 或 `path`；`attack`、`defense`：有限整數且 ≥ 0
  - `searchTurnsLeft`：整數、≥ 0
  - `player.attacksLeft`：整數、`0 ≤ attacksLeft ≤ 1`
- **保留原始資料（硬性）**：
  - 遷移失敗（`migration-failed`）或驗證失敗 → 沿用現有機制：`load()` 純讀取、不改動，下次存檔前先備份並讀回驗證，通過才覆寫。
  - **新增規則**：存檔順利遷移（`migratedFrom != null`）後，**第一次覆寫該 slot 前，也要先備份原始 v1 字串**（逐字、讀回驗證，失敗則拒絕覆寫）。目前只有損壞才備份，這是 Phase 2 新增的 SaveSystem 行為。
  - **`SaveResult` 的相容做法（審查指出原提案會破壞既有測試）**：`SaveResult.ok` 的 `backupKey: string | null` **維持不動**（`SaveSystem.test.ts` 現有的 `toEqual({ ok: true, backupKey: null })` 與讀取 `saved.backupKey` 的斷言都不必修改）。另外新增一個**只在有備份時才出現**的欄位 `backupReason: 'corrupt' | 'migrated'`；沒有備份時不放這個欄位（不是設成 `null`），所以 `toEqual` 比對 `{ ok: true, backupKey: null }` 仍然成立。
  - `GameScreen` 的訊息依 `backupReason` 分開寫（損壞：「舊的存檔已損壞，已備份」；遷移：「舊版存檔已升級，原始資料已備份」），避免對沒有損壞的存檔說它損壞。
  - 審查已確認：此規則與現有 `SaveSystem.test.ts` 沒有衝突。需新增測試：遷移後 save 前備份數為 0、save 後為 1 且內容逐字等於原 v1 字串，`backupReason` 為 `'migrated'`；損壞備份時為 `'corrupt'`；備份失敗時原字串不變且 save 回傳 `backup-failed`。
- 實作前先錄製**真實的 v1 存檔 fixture**（用目前的 Phase 1 程式產生，commit 進 `tests/fixtures/`），遷移測試以它為準，而不是手寫的格式。

## 7. 檔案與依賴方向

```
src/data/enemies.ts            敵人數值表
src/entities/Enemy.ts          型別與工廠
src/world/LineOfSight.ts       視線
src/world/EnemySpawner.ts      生成
src/combat/DamageCalculator.ts 傷害
src/combat/EnemyAI.ts          plan(enemy, ctx) → 行動（純函式）
src/combat/CombatEngine.ts     玩家攻擊、敵人階段套用
src/systems/migrations.ts      MIGRATIONS（從 SaveSystem.ts 抽出）
core/GameEngine.ts             新增 attack 動作；endTurn 內呼叫敵人階段；startRun
UI：MapRenderer（畫敵人與血條）、GameScreen（攻擊輸入）、components/CombatPanel.tsx（敵人資訊）
```
- 依賴方向：`core → combat → entities / world / data`；`combat` 與 `data` 不引用 React、不引用 `components`／`rendering`／`platform`。
- `tests/LogicPurity.test.ts` 的 `NOT_YET_CREATED` 例外（combat、data）會因目錄建立而**依設計失敗**，需要移除。這是對既有測試的唯一必要修改（不是放寬斷言，而是該測試自己要求的動作）。**分步移除**：步驟 2 建立 `data/` 時只移除 `'data'`；步驟 3 建立 `combat/` 時才移除 `'combat'`，確保每一步都是綠燈。審查已同意這不算放寬。
- **攻擊輸入（UI）**：點擊射程內的敵人，或按 `F` 攻擊最近的射程內敵人（距離相同取 id 最小）。移動進入敵人格**不是**攻擊（避免誤觸；也符合無效行動不消耗規則）。

## 8. 已決定事項（9 項皆有結論）

來源標註：「本 session」＝使用者直接在本 session 回覆；「審查 session 轉達」＝使用者在審查 session 回覆、由審查 session 轉達；「照審查建議」＝使用者回覆「照你的建議」，採用審查 session 的建議。轉達的決定若有誤，以使用者在本 session 的更正為準。

| # | 項目 | 結論 | 來源 |
|---|---|---|---|
| 1 | v1 存檔遷移後是否有敵人 | `enemies = []`（清空樓層）。理由：v1 存檔只可能來自 Phase 1 測試，重新生成敵人可能讓玩家出生在敵人旁邊 | 已確認（使用者，審查 session，照審查建議） |
| 2 | 擊殺經驗值 | Phase 2 **不發放**，資料表保留 `xpReward` 欄位；升級屬 Phase 3 | 已確認（使用者，審查 session，照審查建議） |
| 3 | AI 是否使用亂數 | **不使用**。同一狀態必得同一結果，敵人階段 `rngState` 不改變（敵人出生用獨立種子串流） | 已確認（使用者，審查 session，照審查建議） |
| 4 | Hunter 數量與出現方式 | 每層固定 **1 隻**、一開始就存在；搭配已確認的 speed 3 與步行距離 20 感知 | 已確認（使用者，審查 session，照審查建議） |
| 5 | 玩家射程 | Phase 2 固定 **1 格**；遠程攻擊等 Phase 3 武器 | 已確認（使用者，審查 session，照審查建議） |
| 6 | 數值是否在 Phase 2 平衡 | **不平衡**。第 2.1 節維持暫定值，待 Phase 3 有裝備、技能、物品之後一起平衡。Phase 2 只要求：公式正確、行為符合規格、測試鎖住時間點。（本項原先沒有建議，建議由審查 session 補上） | 已確認（使用者，審查 session，照審查建議） |
| 7 | 玩家 HP 影響 AI | 所有非 idle 敵人適用，門檻 `hp*100 <= maxHp*35`；採 **(a2)**：低血量時 `lastSeen` 只在看到玩家時才更新，不全圖透視 | 適用範圍：已確認（使用者，審查 session 轉達）；(a2)：已確認（使用者，本 session） |
| 8 | Boss 與通關 | **接受**：Phase 2 仍沒有 Boss，出口仍鎖定、仍不能通關。這是**已知限制，不是缺陷**。（本項原先沒有建議，建議由審查 session 補上） | 已確認（使用者，審查 session，照審查建議） |
| 9 | Hunter 強度與感知方式 | 兩者並用：speed 3，加上 `senseMode: 'path'`、`senseRange` 20。其他選項（只降速、只改感知、維持原案）不採用 | 已確認（使用者，審查 session 轉達） |

另有一項我自己做的規格解讀，不在上表，已在 2.3 標註：`searchTurnsLeft` 在**到達 `lastSeen` 之後**才開始遞減（進入 search 的階段不遞減）。使用者若想要「進入 search 就倒數」，需另行說明。

## 9. 測試矩陣

不修改、不放寬 Phase 1 既有的 105 個測試的斷言；所有新測試為新增。

| 面向 | 案例 |
|---|---|
| 傷害 | raw ≤ 0 時為 1；一般差值；超過 HP 時 hp 停在 0；MAX_DAMAGE 上限；玩家對敵人與敵人對玩家各一組 |
| 死亡 | 敵人 hp=0 即移除並釋放格子；玩家 hp=0 → `lost`；`lost` 後任何動作都回傳原狀態；玩家死亡後，同一敵人階段的後續敵人不行動；**擊殺敵人後，`player.stats.experience` 與 `level` 都不變**（第 8 節第 2 項，Phase 2 不發放經驗值） |
| 單位佔用 | 兩隻敵人走向同一格：id 小的先到、另一隻不重疊；敵人不能走上出口格；敵人階段前後以 `structuredClone` 比對，原 state 沒有被 mutate |
| hasGameplayChange | 只有敵人 `aiState` 改變為 true；無效攻擊只多一行 log 為 false |
| 回合順序 | 敵人依 id 遞增行動；endTurn 後 turn+1、movesLeft 與 attacksLeft 重置；敵人階段不改玩家的移動力與攻擊次數（只有 endTurn 收尾時重置）；無敵人時與 Phase 1 行為完全一致 |
| 無效行動 | 撞牆、撞敵人格、movesLeft=0、attacksLeft=0、目標不存在、目標已死、超出射程、`lost` 後，皆不消耗資源、不推進回合；`hasGameplayChange` 為 false |
| 感知 | 視線被牆擋住；視線對稱；剛好在 senseRange 邊界（= 與 +1）；Hunter 無視線也能追，但步行距離 20 感知到、21 感知不到（不是曼哈頓距離，繞牆時以步行距離為準）；受擊警覺 |
| Hunter 逃離 | 使用專用的長直走廊測試地圖（至少 60 格長、1 格寬，避免依賴隨機地圖）。玩家持續直線遠離，每回合移動 4 格；Hunter（speed 3）從步行距離 D0 = 10、處於 `chase` 開始。斷言：(1) 每回合 Hunter 敵人階段開始時量到的距離為 `D0 + n + 3`，結束時雙方距離逐回合 +1；(2) 第 7 回合量到 20，Hunter 仍維持 `chase`；(3) 第 8 回合量到 21，Hunter 進入 `search`，`searchTurnsLeft` = 3；(4) 玩家血量為滿（不觸發低血量規則）時，依 2.3 的 `searchTurnsLeft` 語意：第 8 回合進入 `search` 時，`lastSeen`（第 7 回合玩家移動後的位置）距 Hunter 17 步、speed 3，需 6 個階段（第 8～13 回合）走到；第 8～13 回合每個階段結束時狀態都是 `search` 且 `searchTurnsLeft` 仍為 3（途中不得變 `idle`，不得凍結在走廊中間）；第 14、15、16 回合開始時依序 3→2→1→0，第 16 回合回到 `idle`；(5) 對照組：玩家 HP 低於門檻時，同樣局面 Hunter 不進入 `search`（依 (a2)，`lastSeen` 不更新，到達後原地等待）。這個測試用來證明玩家真的有機會甩開 Hunter |
| 狀態機 | idle→chase→search→idle 的完整路徑；search 倒數與重新看到玩家 |
| 低血量等待（a2） | (1) 低血量時，敵人在 `lastSeen` 連續等待多個回合，狀態維持 `chase`，`searchTurnsLeft` 不變；(2) 同一局面，玩家 HP 回升到不算低血量後，下一個敵人階段進入 `search`（`searchTurnsLeft` = 3，該階段不遞減），之後 3 個階段依序 3→2→1→0 回 `idle`；(2b) 近距離案例：`lastSeen` 在敵人相鄰格，進入 `search` 的階段就走到，之後 3 個階段倒數後回 `idle`；(2c) 搜尋途中再次看到玩家立即回 `chase`，`searchTurnsLeft` 重設；(3) N 隻敵人同時在等待時，`endTurn` 照常回傳、回合照常推進（敵人階段無迴圈等待、不會卡住），N 取 1、5、20 |
| 低血量規則 | 門檻：maxHp=30 時 HP 11 不算、HP 10 算（公式 `hp*100 <= maxHp*35`）；maxHp 為其他值（如 20、100、33）的邊界各一組。**同一個局面（敵人處於 `chase` 且玩家已離開其視線），只把玩家 HP 設成「剛好不算低血量」與「剛好算低血量」，斷言決策不同：前者進入 `search`，後者維持 `chase`（採 (a2)：另需斷言低血量時 `lastSeen` 不被更新為玩家當前位置，敵人到達 `lastSeen` 後原地等待）。Drone、Robot、Mutant、Hunter 各一組，不能只測 Hunter（Hunter 以步行距離感知，把玩家放在其 `senseRange` 之外且 `lastSeen` 已離開，即可建立同樣的比較局面）。** `idle` 的敵人在低血量時仍維持 `idle`；`search` 狀態的敵人在低血量時回到 `chase` |
| 攻擊與冷卻 | Drone 冷卻（攻擊→下一回合不能→再下一回合可）；Drone 射程內有視線才攻擊；Robot 每回合攻擊；移動後攻擊；射程內不移動 |
| 尋路 | 牆迂迴；不穿牆、不穿單位（對 100 個 seed 的整個敵人階段檢查每一步）；通道被堵時原地等待；不可達目標不丟例外；起點 = 目標 |
| 生成 | 100 個 seed：敵人都在地板上、不重疊、不在出口與玩家起點、距起點 ≥ 8（或放寬後的 ≥ 4）、每層至少 1 隻；**每層 `kind` 為 `hunter` 的敵人剛好 1 隻，且位於 `enemy` 房**（第 8 節第 4 項）；同 seed 相同；不同 seed 不同；Boss 房無敵人 |
| 確定性 | 同一狀態連續跑兩次敵人階段結果深度相等；敵人階段前後 `rngState` 不變；整局重播（同 seed 同動作序列）逐回合狀態相等 |
| 存讀檔 | v1 fixture 遷移後欄位正確；遷移後第一次覆寫前原始字串被備份且逐字相同；備份失敗時拒絕覆寫且原資料不變；遷移丟例外 → corrupt 且不寫入；`enemies` 與 `attacksLeft` 欄位驗證：**依第 6 節清單逐項、表驅動（與 `CORRUPT_CASES` 同形式），每項至少一個損壞案例**，預期皆為 `corrupt` 且備份流程不受影響；round-trip：戰鬥中途存讀，兩組最終狀態與 rngState 完全一致（沿用 SaveSystem.test 的 round-trip 測試加入敵人） |
| 純度 | `LogicPurity` 掃描新增的 `combat`、`data`、`entities` 檔案，無 `Math.random`／`Date.now` 等 |
| UI（瀏覽器實測） | 敵人與血條顯示；點擊攻擊與 F 鍵；敵人回合後的位置與 log；玩家死亡畫面；1366×768 無遮擋；console 無錯誤 |

## 10. 失敗情境與處置

| 情境 | 處置 |
|---|---|
| 地圖過窄，敵人互相堵住通道 | 原地等待，不報錯；測試覆蓋 |
| 沒有任何符合距離規則的生成格 | 放寬距離；仍無則該房少生成；測試斷言「每層至少 1 隻」，若 100 個 seed 有失敗就調整規則，不降低測試 |
| 敵人與玩家重疊（資料異常或損壞存檔） | `SaveSchema` 判為損壞，走既有備份流程 |
| 敵人階段發生未預期例外 | 不吞例外；reducer 以前一個狀態為準（例外讓上層處理），並加測試確認狀態不被改一半（reducer 不 mutation 原狀態） |
| 存檔遷移失敗 | `corrupt`／`migration-failed`，不覆寫、不刪除原資料，主選單顯示提示 |
| 備份寫入失敗（配額滿） | 拒絕覆寫，自動存檔停用並警告（既有行為） |
| 玩家在敵人階段死亡 | `status='lost'`，後續敵人不行動；自動存檔照常寫入最終狀態 |
| 效能 | 每隻敵人每回合最多 1–2 次 BFS（48×32 格，約 1500 格），十幾隻敵人遠低於一個影格；以測試量測一個敵人階段的耗時上限作為回歸 |

## 11. 實作步驟（核准後才執行，每步完成跑 tsc／vitest／build）

1. 錄製 v1 存檔 fixture（不改程式）。
2. 型別與資料表：`Enemy`、`enemies.ts`、`GameState` 新欄位、`createNewGame` 補預設值；存檔 v2 與遷移、`SaveSchema`、遷移後備份規則；相關測試。
3. `DamageCalculator`、`LineOfSight`、玩家 `attack` 動作與無效行動規則；測試。
4. `EnemySpawner`、`startRun`、換層生成；測試。**App 仍呼叫 `createNewGame`**（切換延到步驟 6，原因見 5.1）。
5. `EnemyAI` 與敵人階段；測試。
6. UI：畫敵人、攻擊輸入、敵人資訊面板；**App 在此步改呼叫 `startRun`**；瀏覽器實測。
7. 全部指令與審查複驗；整理驗收報告。每一步先送審查 session 一輪再進下一步。
