import { describe, expect, it } from 'vitest';
import saveV1Raw from './fixtures/save-v1.json?raw';
import saveV2Raw from './fixtures/save-v2.json?raw';
import saveV3Raw from './fixtures/save-v3.json?raw';

/**
 * Guards the recorded v1 save. Migration tests compare backups against this
 * exact string; if an editor or formatter changed it, those comparisons would
 * silently compare the altered file with itself. The constants live here on
 * purpose (not read from the README).
 *
 * Uses Web Crypto and TextEncoder (available in Node and browsers) so no
 * Node type definitions are needed.
 */
const SAVE_V1_BYTES = 12107;
const SAVE_V1_SHA256 = '1c347c128c6ce3334bf462380816016f4966411e9310ee863a42b94d4ef3eba0';

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

describe('tests/fixtures/save-v1.json integrity', () => {
  it('is byte-for-byte the recorded file', async () => {
    expect(new TextEncoder().encode(saveV1Raw).length).toBe(SAVE_V1_BYTES);
    expect((await sha256Hex(saveV1Raw)).toLowerCase()).toBe(SAVE_V1_SHA256);
  });

  it('has no trailing newline and is a version-1 envelope without Phase 2 fields', () => {
    expect(saveV1Raw.endsWith('\n')).toBe(false);
    const parsed = JSON.parse(saveV1Raw) as { version: number; state: Record<string, unknown> & { player: Record<string, unknown> } };
    expect(parsed.version).toBe(1);
    expect(parsed.state).not.toHaveProperty('enemies');
    expect(parsed.state).not.toHaveProperty('nextEnemyId');
    expect(parsed.state.player).not.toHaveProperty('attacksLeft');
  });
});

/**
 * Same guard for the recorded version-2 save (Phase 3 step 0): the v2 → v3
 * migration tests compare backups against this exact text, so it must never be
 * reformatted or re-saved. Recorded from the unchanged Phase 2 code.
 */
const SAVE_V2_BYTES = 12659;
const SAVE_V2_SHA256 = 'b5aefb9c1926ac3719d26ed12cb85402f0395432e56754932f08dc5e216d7cba';

describe('tests/fixtures/save-v2.json integrity', () => {
  it('is byte-for-byte the recorded file', async () => {
    expect(new TextEncoder().encode(saveV2Raw).length).toBe(SAVE_V2_BYTES);
    expect((await sha256Hex(saveV2Raw)).toLowerCase()).toBe(SAVE_V2_SHA256);
  });

  it('has no trailing newline and is a version-2 envelope with Phase 2 fields but none of Phase 3', () => {
    expect(saveV2Raw.endsWith('\n')).toBe(false);
    const parsed = JSON.parse(saveV2Raw) as {
      version: number;
      state: Record<string, unknown> & { player: Record<string, unknown>; enemies: unknown[] };
    };
    expect(parsed.version).toBe(2);
    expect(parsed.state.enemies.length).toBeGreaterThan(0);
    expect(parsed.state).toHaveProperty('nextEnemyId');
    expect(parsed.state.player).toHaveProperty('attacksLeft');
    for (const phase3 of ['groundItems', 'nextItemId', 'lostReason']) {
      expect(parsed.state, phase3).not.toHaveProperty(phase3);
    }
    for (const phase3 of ['equipment', 'inventory', 'skills', 'skillPicks', 'skillOffer', 'effects', 'itemUsesLeft']) {
      expect(parsed.state.player, phase3).not.toHaveProperty(phase3);
    }
  });

  it('records a run in the middle of a fight: an enemy chasing and wounded, the attack already spent', () => {
    const { state } = JSON.parse(saveV2Raw) as {
      state: {
        turn: number;
        status: string;
        player: { attacksLeft: number };
        enemies: Array<{ kind: string; hp: number; maxHp: number; aiState: string; lastSeen: unknown }>;
      };
    };
    expect(state.status).toBe('playing');
    expect(state.turn).toBe(5);
    expect(state.player.attacksLeft).toBe(0);
    const hunter = state.enemies.find((e) => e.kind === 'hunter')!;
    expect(hunter.aiState).toBe('chase');
    expect(hunter.lastSeen).not.toBeNull();
    expect(hunter.hp).toBeLessThan(hunter.maxHp);
  });
});

/**
 * Same guard for the recorded version-3 save (Phase 4 step 0): the v3 → v4
 * migration tests will compare backups against this exact text, so it must never
 * be reformatted or re-saved. Recorded from the unchanged Phase 3 code (4b2ec77).
 */
const SAVE_V3_BYTES = 14861;
const SAVE_V3_SHA256 = '11f91da84ac541b4420129ac3b916b717f61ca8bf6f64ef5d4197c74499f519c';

describe('tests/fixtures/save-v3.json integrity', () => {
  it('is byte-for-byte the recorded file', async () => {
    expect(new TextEncoder().encode(saveV3Raw).length).toBe(SAVE_V3_BYTES);
    expect((await sha256Hex(saveV3Raw)).toLowerCase()).toBe(SAVE_V3_SHA256);
  });

  it('has no trailing newline and is a version-3 envelope with Phase 3 fields but none of Phase 4', () => {
    expect(saveV3Raw.endsWith('\n')).toBe(false);
    const parsed = JSON.parse(saveV3Raw) as {
      version: number;
      state: Record<string, unknown> & { player: Record<string, unknown> };
    };
    expect(parsed.version).toBe(3);
    for (const phase3 of ['groundItems', 'nextItemId', 'lostReason']) {
      expect(parsed.state, phase3).toHaveProperty(phase3);
    }
    for (const phase3 of ['equipment', 'inventory', 'skills', 'skillPicks', 'skillOffer', 'effects', 'itemUsesLeft']) {
      expect(parsed.state.player, phase3).toHaveProperty(phase3);
    }
    for (const phase4 of ['events', 'pendingEvent', 'boss', 'bossEncounter']) {
      expect(parsed.state, phase4).not.toHaveProperty(phase4);
    }
  });

  it('records equipment, inventory, a learned skill, ground items and a pending skill offer', () => {
    const { state } = JSON.parse(saveV3Raw) as {
      state: {
        status: string;
        floorBossDefeated: boolean;
        groundItems: unknown[];
        enemies: Array<{ summoned?: unknown }>;
        player: {
          equipment: { weapon: string | null; armor: string | null };
          inventory: unknown[];
          skills: unknown[];
          skillPicks: number;
          skillOffer: string[] | null;
        };
      };
    };
    expect(state.status).toBe('playing');
    expect(state.floorBossDefeated).toBe(false);
    expect(state.player.equipment.weapon).not.toBeNull();
    expect(state.player.equipment.armor).not.toBeNull();
    expect(state.player.inventory.length).toBeGreaterThan(0);
    expect(state.player.skills.length).toBeGreaterThan(0);
    expect(state.player.skillPicks).toBeGreaterThanOrEqual(1);
    expect(state.player.skillOffer?.length).toBeGreaterThan(0);
    expect(state.groundItems.length).toBeGreaterThan(0);
    for (const enemy of state.enemies) expect(enemy).not.toHaveProperty('summoned');
  });
});
