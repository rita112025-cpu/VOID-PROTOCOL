# tests/fixtures

## save-v1.json

A real version-1 save file, recorded from the **Phase 1 code** (SAVE_VERSION = 1, before any Phase 2 change) so that migration tests use the actual format instead of a hand-written one.

- Produced by: `createNewGame('v1-fixture')`, then 23 scripted actions (`move` in direction `DIRECTIONS[(i*7)%4]`, with `endTurn` every 5th action), then `createSaveSystem({ now: () => 1_700_000_000_000 }).save('manual', state)`.
- State summary: seed `v1-fixture`, turn 5, player at (8, 26) with 1 move left, 9 rooms, 1 log entry, status `playing`.
- Byte-exact file: 12107 bytes, no trailing newline, SHA-256 `1C347C128C6CE3334BF462380816016F4966411E9310EE863A42B94D4EF3EBA0`. Tests may compare the backup of this save against this exact string, so **do not reformat or re-save this file**.
- v1 state has no `enemies`, `nextEnemyId` or `player.attacksLeft` (added in v2).

## save-v2.json

A real version-2 save file, recorded from the **Phase 2 code** (SAVE_VERSION = 2, before any Phase 3 change; Phase 3 step 0) so that the v2 → v3 migration tests use the actual format instead of a hand-written one.

- Produced by: `startRun('27')`, then 4 × `endTurn`, one `move` up, one `attack` on the Hunter, then `createSaveSystem({ now: () => 1_700_000_100_000 }).save('manual', state)`.
- State summary: seed `27`, turn 5, status `playing`, player at (34, 12) with 30 HP, 3 moves left and no attack left; two enemies: an idle Mutant (id 1) and a Hunter (id 2) that is chasing, at 8 of 12 HP, last seen at (34, 12); `nextEnemyId` 3; 3 log entries.
- Byte-exact file: 12659 bytes, no trailing newline, SHA-256 `B5AEFB9C1926AC3719D26ED12CB85402F0395432E56754932F08DC5E216D7CBA`. Guarded by `tests/Fixtures.test.ts`; **do not reformat or re-save this file**.
- v2 state has the Phase 2 fields (`enemies`, `nextEnemyId`, `player.attacksLeft`) and none of Phase 3's (`groundItems`, `nextItemId`, `lostReason`, and on the player `equipment`, `inventory`, `skills`, `skillPicks`, `skillOffer`, `effects`, `itemUsesLeft`).

## save-v3.json

A real version-3 save file, recorded from the **Phase 3 code** (SAVE_VERSION = 3, commit 4b2ec77, before any Phase 4 change; Phase 4 step 0) so that the v3 → v4 migration tests use the actual format instead of a hand-written one.

- Produced by: `startRun('122')`, then the `looter` balance bot (`decide(state, 'looter')` from `tests/sim/bots.ts`) for 169 actions, stopping at the first state that is `playing` with a weapon and armor equipped, a non-empty inventory, at least one learned skill, a pending skill offer, at least one ground item and at least one enemy; then `createSaveSystem({ storage, now: () => 1_700_000_200_000 }).save('manual', state)`. The recorder was a temporary script, removed afterwards; running it twice gave the same bytes.
- State summary: seed `122`, turn 39, status `playing`, `floorBossDefeated` false; player at (14, 18), Lv 3 (4 XP), 31/38 HP, oxygen 58/60, energy 4/20, 0 moves, 1 attack and 1 item use left; equipped Assault Rifle and Heavy Armor; inventory Heavy Armor ×1, Oxygen Canister ×3, Energy Cell ×1, Medkit ×1; skill Power Strike Lv 1; 1 skill pick with the offer Pulse Wave / Emergency Repair / Tough Hide; one idle Mutant (id 1, 10/10 HP); one ground item (Oxygen Canister at (13, 15)); `nextEnemyId` 6, `nextItemId` 11; 28 log entries.
- Byte-exact file: 14861 bytes, no trailing newline, SHA-256 `11F91DA84AC541B4420129AC3B916B717F61CA8BF6F64EF5D4197C74499F519C`. Guarded by `tests/Fixtures.test.ts`; **do not reformat or re-save this file**. Covered by the existing `tests/fixtures/*.json -text` rule in `.gitattributes`.
- v3 state has the Phase 3 fields and none of Phase 4's (`events`, `pendingEvent`, `boss`, `bossEncounter`, and `summoned` on enemies).

## save-v4.json

A real version-4 save file, recorded from the **Phase 4 code** (SAVE_VERSION = 4, commit b437e6c, before any Phase 5 change; Phase 5 step 0a) so that later Phase 5 changes to the save envelope can prove that an existing v4 save still loads.

- Produced by: `startRun('36')`, then the `looter` balance bot (`decide(state, 'looter')` from `tests/sim/bots.ts`) one action at a time, trying seeds `1`, `2`, ... and stopping at the first state that is `playing` with a weapon, armor and chip equipped, a non-empty inventory, at least one learned skill, at least one resolved event and no pending one, a dormant Boss (`bossEncounter` `spawned`), at least one ground item and a Guardian; then `createSaveSystem({ storage, now: () => 1_700_000_300_000 }).save('manual', state)`. The recorder was a temporary test file, removed afterwards; running it twice gave the same bytes.
- State summary: seed `36`, turn 12, status `playing`, floor 1; player at (16, 19), Lv 2 (2 XP), 34/34 HP, oxygen 49/60, energy 20/20, 0 moves, 1 attack and 1 item use left; equipped Plasma Pistol, Light Armor and Critical Chance chip; inventory Oxygen Canister ×1, Energy Shield ×1; skill Power Strike Lv 1; one resolved event (Trapped Survivor, room 1); five enemies: an idle Mutant (id 1), an idle Drone (id 2), a Hunter (id 3) searching, the Elite Guardian (id 4, 25/25 HP, `guard` `{ actions: 0, active: false }`) and the CORE OVERSEER (id 5, 90/90 HP, dormant); 2 ground items; `nextEnemyId` 6, `nextItemId` 8; 16 log entries.
- Byte-exact file: 14783 bytes (the Chinese log text is UTF-8), no trailing newline, SHA-256 `5DFCAEA7ABCAA7167F5C4C1360609C4E7C9164758071F7082E7CB08FA1AE4850`. Guarded by `tests/Fixtures.test.ts`; **do not reformat or re-save this file**. Covered by the existing `tests/fixtures/*.json -text` rule in `.gitattributes`.
- v4 state has every field of Phase 4 (`events`, `pendingEvent`, `boss`, `bossEncounter`, and the guardian's `guard`).

## progress-v1.json

A real version-1 cross-run record (`void-protocol:progress`), recorded from the **Phase 5A code** (PROGRESS_VERSION = 1, commit 67145b7, before Phase 5 step 6) so that later versions can prove that existing records upgrade without losing a run.

- Produced by: playing three runs to the end with the balance bots (`decide` from `tests/sim/bots.ts`) and recording each with `recordFinishedRun`: seed `T2722` as `explorer`, seed `32` as `fighter`, seed `T2722` as `looter`. The clock was injected, ten minutes apart, starting at 1766700600000.
- Contents: lost to an enemy (turn 18, Lv 1); suffocated (turn 64, Lv 3, Emergency Repair Lv 2); won (turn 32, Lv 2, Energy Blade, Critical Chance, Emergency Repair Lv 1).
- Byte-exact file: no trailing newline, SHA-256 `C4816B931485A9A89539E834A70AADDBE018523A0B205C125E7A43305E24C34A`. Guarded by `tests/ProgressMigration.test.ts`; **do not reformat or re-save this file**. Covered by the existing `tests/fixtures/*.json -text` rule in `.gitattributes`.
