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
