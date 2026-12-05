# VOID PROTOCOL — 規格決策紀錄

本文件記錄已由使用者確認的決策，以及尚未確認、不得自行假設的項目。

**驗收紀錄**：Phase 1 已由使用者驗收通過（使用者本人宣告；此行記錄於 2026-11-24）。Phase 2 已由使用者驗收通過（使用者在審查 session 宣告、由審查 session 轉達；此行記錄於 2026-11-25）。Phase 3 已由使用者驗收通過（使用者本人宣告，經審查 session 轉達，記錄於 2026-12-03；使用者於 2026-12-05 在實作 session 再次親自宣告）。Phase 4 尚未開始。

## 已確認決策（2026-11-20）

1. 地圖先做 1 層，每層 8–10 間房；先驗證完整探索流程，後續再擴充多層。
2. 永久解鎖先規劃 3 個角色能力、3 個難度。
3. 永久解鎖只開放新選項，不直接增加角色基礎數值。
4. RNG 必須保存 Seed 與當前 PRNG 狀態；遊戲邏輯禁止直接使用 `Math.random()`。
5. 存檔必須支援版本識別與遷移。
6. 損壞存檔必須先安全備份原始資料，備份成功前不得覆蓋或刪除。
7. 地圖生成至少以 100 個不同 Seed 執行自動化測試，驗證連通性、必要房型、Boss 與出口鎖定條件。
8. 存讀檔測試必須驗證 RNG 序列及遊戲狀態一致性。

## 實作約定

### 地圖模型
- 單一 tile grid（預設 48×32），tile 為 `wall` / `floor` / `exit`。
- 房間是互不重疊的矩形（間距 ≥ 2 格牆），以 L 形走廊連接：Prim 最小生成樹保證全連通，另加 1–2 條環路。
- 外框一律為牆。
- 房型：起點 1、Boss 1（離起點步行距離最遠）、出口 1（第二遠）、敵人 / 補給 / 事件各至少 1，其餘隨機。
- **Invariant：出口在本層 Boss 被擊敗前鎖定**（`GameState.floorBossDefeated`）。踩上鎖定的出口不會過關。
- 出口觸發時機：踏入出口格時；或玩家已站在出口上、出口解鎖後的下一次「結束回合」。不需要離開再踩回。
- 任意 seed 若生成失敗會丟出 `MapGenerationError`，主選單提示換 seed，不會白屏；測試以 1000 個固定 seed 量測失敗率必須為 0。
- 鍵盤：帶 Ctrl / Meta / Alt 的按鍵不攔截；允許按住方向鍵連續移動（受移動力限制）。
- 每層地圖 seed = `hash(hash(seed) + ":floor:" + floor)`，同 seed 同層必得相同地圖。

### 隨機與時間
- `GameState.rngState` 保存 run RNG（mulberry32，uint32）狀態；邏輯層以 `RandomGenerator.fromState` 取用後寫回。
- `src/core`、`world`、`combat`、`entities`、`systems`、`data` 不得出現 `Math.random`、`Date.now`、`new Date`、`getRandomValues`、`performance.now`，由 `tests/LogicPurity.test.ts` 強制。
- 時間由呼叫端注入（`SaveSystem` 的 `now`）。UI 層只用 `crypto.getRandomValues` 產生預設 seed。

### 存檔
- 格式：`{ version, savedAt, state }`，目前 `SAVE_VERSION = 1`。
- 遷移：`MIGRATIONS[n]` 將 v(n) 升到 v(n+1)，依序套用；缺少任一步即視為不相容。
- 版本高於目前支援者視為不相容，不讀入。
- 讀取結果：`empty` / `ok`（含 `migratedFrom`）/ `corrupt` / `unavailable`。**`load()` 純讀取，永不寫入 storage**；損壞存檔原封保留，主選單持續提示直到被覆寫。
- 備份時機：`save()` 要覆寫一個無法解析的存檔前，先把原字串備份到 `<key>:backup:<time>`（同名已存在則加 `:<n>` 流水號，備份不互相覆蓋）。
- **備份成功的定義**：`setItem(backupKey)` 未丟例外，且 `getItem(backupKey)` 讀回與原字串完全相同。成功後才覆寫原 key；失敗則原 key 一字不動、拒絕覆寫，自動存檔停用並顯示警告。
- 驗證涵蓋 log 每一筆（`turn` 為正整數、`message` 為字串），避免損壞內容在 UI 渲染時崩潰。
- **存檔 v2（Phase 2 步驟 2）**：`SAVE_VERSION = 2`。新增 `enemies`、`nextEnemyId`、`player.attacksLeft`。`MIGRATIONS[1]`（`src/systems/migrations.ts`）把 v1 升級為「敵人已清空的樓層」。
  - 敵人驗證（`SaveSchema`）：座標需為界內可走格、非出口格、不重疊（含玩家）；id 嚴格遞增、`nextEnemyId` 大於最大 id；`hp` 為 1～maxHp（已死亡的敵人不留在清單）；各數值在 `ENEMY_LIMITS` 範圍內（刻意放寬，平衡不會讓舊存檔變成損壞）；`aiState` 不是 `idle` 時 `lastSeen` 不得為 null；`searchTurnsLeft` 為 0～`SEARCH_TURNS`；`cooldownLeft` 為 0～`cooldown`；`player.attacksLeft` 為 0～`ATTACKS_PER_TURN`。
  - **遷移後備份**：成功遷移的舊版存檔，在該 slot 第一次被覆寫前，原始文字會先逐字備份（讀回驗證，失敗則拒絕覆寫）。`SaveResult.ok` 保留 `backupKey`，並在有備份時多一個 `backupReason: 'corrupt' | 'migrated'`（沒有備份時不放此欄位）。UI 依原因分開顯示。
  - 真實 v1 存檔 fixture：`tests/fixtures/save-v1.json`，由 `tests/Fixtures.test.ts` 以雜湊值鎖定。
- **存檔 v3（Phase 3 步驟 1）**：`SAVE_VERSION = 3`。新增 `player.equipment`、`inventory`、`skills`、`skillPicks`、`skillOffer`、`effects`、`itemUsesLeft`，以及 `groundItems`、`nextItemId`、`lostReason`。`MIGRATIONS[2]` 把 v2 升級為：無裝備、背包空、沒有技能、`itemUsesLeft` 1、地上沒有物品；`status` 為 `lost` 的存檔 `lostReason` 設為 `'enemy'`，其餘為 null；`level`、`experience` 原樣保留。
  - **遷移的預設值一律是字面值**，`src/systems/migrations.ts` 不得有執行時的 import（`import type` 不受限），由 `tests/MigrationV3.test.ts` 掃描原始碼把關。v1→v2 的 `attacksLeft` 也因此改為字面值 1（行為不變）。
  - 驗證（`SaveSchema`，上限放在 `PLAYER_LIMITS`、`MAX_ITEM_ID`，刻意放寬、只增不減，不引用 `balance.ts` 或任何會被平衡調整的表）：`hp`／`oxygen`／`energy` 為整數且 0～存檔中的最大值；`maxHp` ≤ 9999、`maxOxygen`、`maxEnergy` ≤ 999；`level` 1～99；`experience` 0～1,000,000（不引用升級門檻）；`attack`、`defense` 仍只要求有限數字。裝備 id 必須屬於該欄位。背包最多 8 格、每格 1～9，裝備類 count 為 1，同種消耗品不得分在兩格。技能 id 不重複、等級 1～3；`skillPicks` 0～99；`skillOffer` 為 null 或 1～3 個不重複、尚未滿級的技能，且要求 `skillPicks ≥ 1` 與 `status` 為 `playing`。效果不重複、`turnsLeft` 1～99。`itemUsesLeft` 為 0 或 1。`attacksLeft`：沒有武器時上限 `ATTACKS_PER_TURN`（1），有武器時上限 9。地面物品：id 嚴格遞增、`nextItemId` 大於最大 id、位置為界內地板格且不是出口。跨欄位：`status === 'lost'` ⇔ `lostReason` 非 null（`'enemy'` 或 `'suffocation'`）；`hp === 0` 時 `status` 必須是 `lost`。
  - **資料表（`src/data/weapons.ts`、`items.ts`、`skills.ts`、`balance.ts`）**：id 為穩定字串，**已發布的 id 只增不減**（移除或改名要新存檔版本與遷移；`tests/DataTables.test.ts` 內有寫死的已發布 id 清單）。資料表測試只驗證不受平衡影響的性質（唯一、型別與範圍、技能單調性）；最終數值在步驟 6 平衡後才固定並寫進 `docs/BALANCE.md`。
  - 真實 v2 存檔 fixture：`tests/fixtures/save-v2.json`，由 `tests/Fixtures.test.ts` 以雜湊值鎖定。
  - `CombatEngine` 在敵人打倒玩家時設 `lostReason: 'enemy'`（步驟 3 的 `defeatPlayer` 會把所有致死來源收斂到同一個函式）。
- **自動存檔時機**：只有遊戲狀態發生有效變更（log 以外任一欄位不同，由 `hasGameplayChange` 判定）才寫入 auto。開啟遊戲畫面、讀檔、新局初始化、撞牆、移動力為 0 時的移動都不寫入。
- **讀取手動存檔**：依使用者規格「有自動存檔就確認」，auto slot 有資料時（可讀，含已通關或與手動存檔相同；或損壞）先顯示確認框，寫明目前自動存檔的 Seed 與回合（損壞時改為說明會先備份）；取消則不載入、不寫入。auto 為空或無法存取時不顯示確認框。已確認（使用者，2026-11-20）維持此規格：只要有自動存檔就確認，不改為「僅在可繼續且不同時確認」。
- **存檔錯誤顯示**：主文案只用玩家可理解的說明；錯誤代碼（`CorruptCode` 或 `storage-unavailable`）與例外摘要收在「技術詳細資訊」可展開區塊，並遮蔽本機絕對路徑。顯示錯誤不會刪除或覆寫存檔。
- 新增狀態欄位時，必須同步擴充 `tests/SaveSystem.test.ts` 的 round-trip 測試，並視需要新增 migration。

## 戰鬥規則（Phase 2 步驟 3）

- **傷害**：`clamp(floor(攻擊) − floor(防禦), 1, 999)`，一律整數（避免日後小數攻擊讓敵人 hp 變小數，存檔讀回時被判成損壞）。血量最低扣到 0。
- **玩家攻擊**：射程固定 1 格（曼哈頓距離），每回合 1 次（`attacksLeft`），結束回合後恢復。無效情況（沒有攻擊次數、目標不存在或已被擊倒、超出射程）只多一行 log，不消耗資源、不推進回合。
- **擊殺**：敵人立即從 `enemies` 移除，格子釋放；Phase 2 不發放經驗值與等級。**受擊未死**的敵人立即 `chase`，`lastSeen` = 玩家當前位置（不論視線），`searchTurnsLeft` = 0。
- **移動**：敵人佔用的格子與牆一樣不可進入，不消耗移動力，只多一行「前方有敵人。」。
- **視線（`hasLineOfSight`）**：沿 Bresenham 線，中間（不含兩端）有牆或界外即擋住；**對角步若兩側格子同時是牆也擋住**（審查建議：單位只能四方向移動，走不過的縫隙視線也不該穿過）。a→b 或 b→a 任一方向通即視為有視線（對稱）。使用者若有不同意見可覆寫此規則。

## 敵人生成（Phase 2 步驟 4）

- `spawnEnemies(seed, floor, map, playerStart)`：只用獨立串流 `${seed}:spawn:${floor}`（不碰地圖種子，也不碰 run RNG），結果只由 seed 與層號決定。
- 只有房型為 `enemy` 的房間生成：每間 1–2 隻（drone 30／robot 40／mutant 30 的權重），整層另外固定 **1 隻 Hunter**，放在隨機一間 enemy 房。start、exit、boss、supply、event、empty 房不放敵人。
- 格子：地板、非出口、不重疊，且與玩家起點的**步行距離 ≥ 門檻**。門檻整層統一：enemy 房有任何一格距離 ≥ 8 就用 8，否則整層放寬成 4；連 4 都沒有就不生成（只是防呆，實測 1000 個 seed 的第 1 層以及 100 個 seed 的第 2、3 層全部使用 8，從未放寬）。
- Hunter 先放置（確保放得進去），但 **id 最大**，所以在敵人階段最後行動；其他敵人依房間 id 遞增、放置順序編號。id 每層從 1 開始，`nextEnemyId` = 敵人數 + 1。
- `startRun(seed)` = `createNewGame(seed)` + 第 1 層敵人，不多加 log；`createNewGame` 維持無敵人的樓層（v1 遷移後的存檔也是）。換層（`enterFloor`）時依同樣規則生成新樓層的敵人。
- **App 切換延到步驟 6**：畫面在步驟 4、5 還不能畫敵人也不能攻擊，現在切換玩家會遇到看不見的敵人擋路。步驟 4 完成時 App 仍呼叫 `createNewGame`，由 `tests/StartRun.test.ts` 固定。

## 敵人 AI 與敵人回合（Phase 2 步驟 5）

- **回合**：玩家按「結束回合」後，所有敵人依 id 由小到大各行動一次（每隻看到的是前面敵人行動後的最新狀態），然後回合數 +1、移動力與攻擊次數恢復。沒有敵人時敵人階段什麼都不做，與 Phase 1 完全相同。玩家 HP 到 0 時立即結束：狀態為 `lost`、**回合數不推進**、後面的敵人不再行動。敵人階段不使用亂數（`rngState` 不變）。
- **感知**：`sight`（Drone、Robot、Mutant）= 曼哈頓距離 ≤ `senseRange` 且有視線；`path`（Hunter）= 步行距離（只把牆當障礙）≤ `senseRange`，不需視線。
- **狀態機**：`idle` 看到玩家 → `chase`（記下玩家位置，log 一行「發現了你！」）；`chase` 看不到玩家且玩家血量正常 → `search`（倒數 = 3）；看到 → 更新位置；`search` 看到 → `chase`。回到 `idle` 時 `lastSeen` 設為 null。`idle` 敵人只靠自己看到玩家，或被攻擊而醒來。
- **低血量（玩家 `hp*100 <= maxHp*35`）**：所有非 idle 敵人不進入 `search`：`chase` 看不到玩家時維持 `chase`，`lastSeen` 不更新（走到最後看到的位置後原地等待），`search` 的敵人回到 `chase`。血量回升後，原地等待的敵人下一階段進入 `search`。**以每隻敵人行動當下的玩家血量判斷**，所以同一階段前面的敵人把玩家打進低血量，後面的敵人會跟著改變行為。
- **搜尋倒數**：進入 `search` 的階段不遞減；之後每個階段開始時，若已「到達」才 −1，減到 0 回 `idle`。**到達** = 站在 `lastSeen` 上，或 `lastSeen` 是敵人不能進入的格子（出口格，或被別的單位占住，包含玩家本人）而站在相鄰格。
- **移動**：目標一律是 `lastSeen`。逐格移動，最多 `speed` 格，**已在射程內（射程 > 1 者需有視線）或已到達就停**；已在射程內的敵人不移動，即使冷卻中。路徑先把其他敵人、玩家、出口格當障礙；找不到才改走只有牆與出口是障礙的路，走到下一格被占用為止並原地等待；都找不到就不動。敵人不進入出口格、不與任何單位重疊、不穿牆。
- **攻擊**：冷卻結束且玩家在射程內才攻擊，傷害 `calculateDamage(敵人 attack, 玩家 defense)`，log 寫誰與造成多少；玩家被擊倒再寫一行。攻擊後 `cooldownLeft = cooldown`，否則每階段 −1。任何攻擊都讓該敵人 `chase`、`lastSeen` = 玩家位置。

## 畫面與輸入（Phase 2 步驟 6）

- **開局**：App 改呼叫 `startRun`（有敵人的真實開局）。`GameScreen` 以 `runId` 作為 `key`，每次開局（新遊戲、繼續、重新開始）都重新掛載，因為它的 reducer 狀態與自動存檔基準只在掛載時取自傳入的狀態。
- **繪製**：每種敵人一個形狀加一個字母（Drone 菱形 D、Robot 方形 R、Mutant 三角形 M、Hunter 圓形 H），上緣有血條；外框顏色表示狀態（待命灰、追擊紅、搜尋琥珀虛線）；玩家本回合可攻擊且在射程內的敵人加一圈虛線。玩家被擊倒時地圖變暗。
- **攻擊輸入**：點擊射程內的敵人，或按 F 攻擊最近的（距離相同取 id 最小）；側欄敵人資訊面板也有「攻擊」按鈕。射程內沒有敵人時按 F，畫面顯示暫時提示（不寫進 state）。
- **鍵盤**：Ctrl／Meta／Alt 組合與輸入框內的按鍵不處理；方向鍵與 WASD 可長按連續移動；**Space、Enter、F 忽略長按**（避免連續結束回合或連續攻擊）；Space、Enter 在聚焦的按鈕上交給按鈕本身（避免按鈕點擊與快捷鍵同時觸發而連跳兩回合）。遊戲內按鈕點擊後會取消焦點，讓快捷鍵繼續可用。
- **點擊座標**：以 canvas 的內容區（`getBoundingClientRect` 加 `clientLeft`／`clientTop`，大小用 `clientWidth`／`clientHeight`）換算，不含 1px 邊框，並隨 CSS 縮放。
- **紀錄**：顯示時把「同一回合、同訊息」的連續紀錄合併成「訊息 ×N」；GameState 與存檔格式不變。
- **被擊倒**：側欄顯示「你被擊倒了」卡片（回合數、Seed，按鈕「以相同 Seed 重新開始」與「回主選單」），不遮住地圖。被擊倒的存檔不會出現「繼續遊戲」。
- **主選單**：存檔由舊版升級時顯示「此存檔由舊版（vN）升級，第一次存檔前會先備份原始資料」。

## 有效數值、裝備與物品（Phase 3 步驟 2）
- `effectiveStats(player)`（`src/systems/StatsSystem.ts`，純函式）= 基礎數值 + 裝備 + 暫時效果；永久加成（升級、被動技能）已寫進 `player.stats`。**沒有裝備與效果時，每個欄位與基礎值逐位相等**（含小數攻擊）。傷害、移動、攻擊次數、射程、回合重置全部讀有效數值。
- 動作：`useItem { item }`、`equip { item }`、`unequip { slot }`。每回合 1 次物品行動（`itemUsesLeft`，`endTurn` 重置）。無效動作只多一行 log、不消耗資源、不推進回合。
  - `useItem` 拒絕：不是消耗品、背包沒有、沒有物品行動、HP／氧氣／能源已滿、呼吸器效果進行中（**拒絕，不刷新計時**，審查同意）。
  - `equip`：先把新裝備從背包取出再放回舊裝備，所以背包滿時換裝也一定成功。`unequip` 背包滿則拒絕。
  - 背包：容量 8、堆疊上限 9；**同種消耗品只佔一格**（存檔驗證要求），所以滿 9 的堆疊不能再收；裝備類每件一格。
- **換裝與本回合資源（審查建議 (a)，玩法規則，使用者可覆寫）**：`movesLeft` 只夾低不補高；**只要武器欄改變（裝上、換掉、卸下），本回合 `attacksLeft` 直接設為 0**（「換武器需要時間」），否則同一回合可以先用連射武器開一槍再換高傷害武器多打一次。防具與晶片不影響 `attacksLeft`。下一次回合重置才給新武器的完整次數。
- 攻擊（`playerAttack`）：拒絕順序為 沒有攻擊次數 → 目標不存在 → 超出射程 → 不在視線內（遠程武器，用 `hasLineOfSight`）→ 能源不足；成功時扣武器的能源（Railgun）。`targeting.ts` 的 `reachProblem` 是射程與視線的唯一判斷，畫面與引擎共用。
- 尚未做（後續步驟）：Energy Shield 觸發（步驟 3，與能源一起）、氧氣與能源恢復、暴擊（步驟 5）、拾取與地面物品（步驟 4）、所有 UI（步驟 7）。

## 生存結算（Phase 3 步驟 3）
- **致死統一流程**：`defeatPlayer(state, reason)`（`src/systems/DefeatSystem.ts`）是唯一讓玩家倒下的函式：HP 0、`status 'lost'`、`lostReason`、一行 log（enemy「你被擊倒了……」、suffocation「你窒息了……」）；回合數不推進，之後任何動作回傳同一個 state。
- **endTurn 順序**：敵人階段 → 玩家倒下則結束（enemy）→ `survivalTick` → 窒息倒下則結束（suffocation）→ 回合 +1 並重置移動、攻擊、物品行動 → 站在出口且 Boss 已擊敗則離開。敵人先於窒息；窒息致死先於離開出口。
- **survivalTick**（`src/systems/OxygenSystem.ts`）：(1) 氧氣消耗 `OXYGEN_DRAIN_PER_TURN`，不消耗的情況：呼吸器效果進行中，或 Oxygen Efficiency 晶片的偶數回合（`(turn − 1) % oxygenDrainEvery !== 0`，第 1 回合消耗）；氧氣不為負；剛降到 0 寫一行「氧氣耗盡」；平常的消耗不寫 log。(2) 氧氣為 0 且沒有呼吸器效果時 HP −`SUFFOCATION_DAMAGE`，**無視防禦與護盾、不花能源**，每回合寫一行 log；HP 到 0 即 `defeatPlayer('suffocation')` 並跳過 (3)(4)。(3) 能源恢復：`min(maxEnergy, energy + energyRegen)`。(4) 效果倒數，到 0 移除；呼吸器使用時 15，使用後的第 1～15 次結算都不消耗氧氣，第 16 次恢復。
- **已確認（使用者，審查 session 轉達）：B**：氧氣已是 0 時，進行中的呼吸器也擋住窒息傷害（HP 不變、氧氣仍為 0）；效果結束後氧氣仍為 0 則恢復窒息。實作是 `OxygenSystem.ts` 窒息條件裡的 `!effective.oxygenFree`，只影響窒息，不影響氧氣消耗的其他規則。呼吸器重複使用仍然拒絕。
- **Energy Shield**：敵人命中時，若防具是 Energy Shield、能源 ≥ 其成本、**且本次傷害大於最低傷害 1**，則扣能源並把傷害減去 `shieldReduction`（最低 1），log 寫「護盾吸收了 N 點」。傷害已是 1 時不觸發，避免白白燒能源（審查同意）。護盾只作用於敵人攻擊。

## 補給房物品、拾取與敵人掉落（Phase 3 步驟 4）
- **生成**（`src/world/LootSpawner.ts`，種子 `${seed}:loot:${floor}`，不碰 `rngState`）：只對 `supply` 房間，每間 `SUPPLY_ITEMS_MIN`～`MAX` 個、位置為房內隨機地板格（非出口，同格可多個）；**整層第 1 個物品固定為氧氣罐、第 2 個固定為 1 件裝備**（所以每層都保證兩者），其餘依 `LOOT_WEIGHTS`。id 從 1 遞增，`nextItemId` = 個數 + 1。`createNewGame` 仍是空樓層；`startRun` 與換層（`enterFloor`）才放物品，換層時舊樓層的物品消失。
- **敵人掉落**：`rollDrop(seed, floor, enemyId)`，種子 `${seed}:drop:${floor}:${enemyId}`，只由這三個值決定（與擊殺時機、武器、`rngState` 無關）；機率 `DROP_CHANCE_PERCENT`，只掉消耗品（`DROP_WEIGHTS`）。掉在敵人倒下的格子，id 為 `nextItemId`。**掉落訊息併在擊殺那一行**（「…擊敗了它！它掉落了 X。」），所以擊殺永遠只多一行 log、最後一行一定含「擊敗」（審查要求，保住 PlayerAttack 既有斷言）。
- **自動拾取**（`src/systems/PickupSystem.ts`）：成功走到新格子之後，該格的物品依 id 順序放進背包；放不下（8 格滿且無可堆疊、或同種消耗品已堆到 9）的**留在地上**，每個寫一行「背包已滿，X 留在地上」，成功的寫「撿到 X」。拾取不耗物品行動、不另耗移動力；被牆、敵人擋住或移動力為 0 的移動不觸發；起始所在格的物品要離開再走回來才撿。
- 畫面（`MapRenderer`）還不畫地上的物品，步驟 7 才做；目前只有 log 看得到。

## 經驗值、升級、技能與暴擊（Phase 3 步驟 5）
- **經驗值**：擊殺給 `ENEMY_DEFS[kind].xpReward`；`experience` 是「目前等級內」的經驗值。`grantExperience`（`src/systems/ExperienceSystem.ts`）用 while 迴圈逐級升級並保留剩餘；`xpToNext(level)` 在 `level ≥ MAX_LEVEL` 時為 Infinity。每升一級：`maxHp +LEVEL_UP_MAX_HP` 且 HP 同量回復、到達 `LEVEL_UP_ATTACK_AT`（3、5 級）時攻擊 +`LEVEL_UP_ATTACK`、`skillPicks +1`（上限：15 減已學總等級）。等級 ≥ `MAX_LEVEL` 的玩家（存檔可到 99）擊殺時等級與經驗都不變、不出選項。舊存檔的經驗值若高於目前門檻，下一次擊殺就一路補升。
- **擊殺訊息**：經驗、掉落、升級都併在擊殺那一行（「…擊敗了它！獲得 N 點經驗。它掉落了 X。升到 Lv N！請選擇技能。」），擊殺永遠只多一行 log。
- **技能選項**（`src/systems/SkillOffer.ts`）：候選為尚未滿級的技能；種子 `${seed}:skills:${已學技能數}:${已學總等級}`，不碰 `rngState`；最多 3 個、依技能表順序；候選 ≤ 3 個就全給；沒有可學的技能時把待選次數歸 0。
- **選擇阻擋**：`skillOffer` 非 null 時，除 `chooseSkill` 以外的動作一律拒絕（log「請先選擇技能。」，狀態不變）。`chooseSkill` 只接受選項內的技能；未學則學 1 級、已學則升 1 級；被動技能只把與前一級的**差額**寫進基礎數值（Tough Hide：defense；Lung Capacity：maxOxygen 與目前氧氣）；還有待選次數時立刻出下一組選項。
- **主動技能**（`src/systems/SkillSystem.ts`）：Power Strike（目前武器射程與視線內單一目標，傷害 `calculateDamage(有效攻擊 × 倍率, 防禦)`）、Pulse Wave（曼哈頓距離 ≤ range 的所有敵人，距離 1 不需視線、更遠需視線）消耗 1 次攻擊與技能能源；Emergency Repair 回復 HP，消耗物品行動與能源、HP 已滿拒絕。拒絕順序：沒學會／被動 → 沒有攻擊次數或物品行動 → 能源不足 → 目標無效／超出射程／無視線／範圍內沒有敵人。**技能不暴擊、只付技能自己的能源（不另付武器能源）**（審查同意）。
- **暴擊**：只作用於基本攻擊。通過所有拒絕檢查後，有效爆擊率 > 0 才從 `rngState` 抽一次 `int(1, 100)`，≤ 爆擊率即暴擊，傷害 `min(999, 傷害 × CRIT_MULTIPLIER)`，抽完寫回 `rngState`；爆擊率為 0 時不抽。敵人不暴擊，敵人階段不碰 `rngState`。
- **步驟 5 到 7 之間的已知狀態**：畫面還沒有技能選擇對話框，升級後在瀏覽器裡會停在「請先選擇技能」（狀態仍是合法存檔，步驟 7 加上對話框後可以接著玩）。審查 session 已轉告使用者。

## 尚未確認（不得自行假設）

- 3 個角色能力與 3 個難度的具體內容。
- 多層擴充時的樓層數與跨層規則。
- 音效素材來源（目前規劃 WebAudio 合成）。
- Playwright 使用下載的 Chromium 或系統已安裝的 Chrome / Edge。
- 「匯出存檔」功能是否需要（目前備份失敗時只顯示警告並停用自動存檔）。
