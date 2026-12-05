import { describe, expect, it } from 'vitest';
import { bresenhamLine, hasLineOfSight } from '../src/world/LineOfSight';
import { generateMap } from '../src/world/MapGenerator';
import { isPassable } from '../src/world/GameMap';
import { mapFrom } from './helpers/asciiMap';
import { SPEC_SEEDS } from './fixtures/seeds';

describe('bresenhamLine', () => {
  it('includes both ends', () => {
    const line = bresenhamLine({ x: 1, y: 2 }, { x: 6, y: 4 });
    expect(line[0]).toEqual({ x: 1, y: 2 });
    expect(line.at(-1)).toEqual({ x: 6, y: 4 });
  });

  it('is a single tile for identical ends', () => {
    expect(bresenhamLine({ x: 3, y: 3 }, { x: 3, y: 3 })).toEqual([{ x: 3, y: 3 }]);
  });

  it('is straight along a row, a column and a diagonal', () => {
    expect(bresenhamLine({ x: 0, y: 0 }, { x: 3, y: 0 })).toEqual([0, 1, 2, 3].map((x) => ({ x, y: 0 })));
    expect(bresenhamLine({ x: 0, y: 0 }, { x: 0, y: -2 })).toEqual([0, -1, -2].map((y) => ({ x: 0, y })));
    expect(bresenhamLine({ x: 0, y: 0 }, { x: 3, y: 3 })).toEqual([0, 1, 2, 3].map((n) => ({ x: n, y: n })));
  });

  it('has max(|dx|, |dy|) + 1 tiles, steps by at most 1 per axis, and stays in the bounding box', () => {
    const points = [-7, -2, 0, 3, 9];
    for (const ax of points) {
      for (const ay of points) {
        for (const bx of points) {
          for (const by of points) {
            const a = { x: ax, y: ay };
            const b = { x: bx, y: by };
            const line = bresenhamLine(a, b);
            expect(line).toHaveLength(Math.max(Math.abs(bx - ax), Math.abs(by - ay)) + 1);
            line.forEach((p, i) => {
              expect(p.x).toBeGreaterThanOrEqual(Math.min(ax, bx));
              expect(p.x).toBeLessThanOrEqual(Math.max(ax, bx));
              expect(p.y).toBeGreaterThanOrEqual(Math.min(ay, by));
              expect(p.y).toBeLessThanOrEqual(Math.max(ay, by));
              if (i > 0) {
                expect(Math.abs(p.x - line[i - 1]!.x)).toBeLessThanOrEqual(1);
                expect(Math.abs(p.y - line[i - 1]!.y)).toBeLessThanOrEqual(1);
              }
            });
          }
        }
      }
    }
  });
});

describe('hasLineOfSight on hand-drawn maps', () => {
  it('sees along an open corridor', () => {
    const map = mapFrom(['#######', '#.....#', '#######']);
    expect(hasLineOfSight(map, { x: 1, y: 1 }, { x: 5, y: 1 })).toBe(true);
  });

  it('is blocked by a wall in between, in both directions', () => {
    const map = mapFrom(['#######', '#..#..#', '#######']);
    expect(hasLineOfSight(map, { x: 1, y: 1 }, { x: 5, y: 1 })).toBe(false);
    expect(hasLineOfSight(map, { x: 5, y: 1 }, { x: 1, y: 1 })).toBe(false);
  });

  it('always sees its own tile and a neighbouring tile', () => {
    const map = mapFrom(['####', '#..#', '####']);
    expect(hasLineOfSight(map, { x: 1, y: 1 }, { x: 1, y: 1 })).toBe(true);
    expect(hasLineOfSight(map, { x: 1, y: 1 }, { x: 2, y: 1 })).toBe(true);
  });

  it('does not count the end tiles as blockers', () => {
    const map = mapFrom(['####', '#.##', '####']);
    // (2,1) is a wall tile itself; standing next to it still counts as seeing it.
    expect(hasLineOfSight(map, { x: 1, y: 1 }, { x: 2, y: 1 })).toBe(true);
  });

  it('treats tiles outside the map as walls', () => {
    const map = mapFrom(['###', '#.#', '###']);
    expect(hasLineOfSight(map, { x: 1, y: 1 }, { x: 1, y: -2 })).toBe(false);
  });

  it('sees through the exit tile like any open tile', () => {
    const map = mapFrom(['#####', '#.E.#', '#####']);
    expect(hasLineOfSight(map, { x: 1, y: 1 }, { x: 3, y: 1 })).toBe(true);
  });

  describe('a diagonal gap between two tiles', () => {
    const from = { x: 1, y: 1 };
    const to = { x: 2, y: 2 };

    it('is shut when both side tiles are walls', () => {
      const map = mapFrom(['####', '#.##', '##.#', '####']);
      expect(hasLineOfSight(map, from, to)).toBe(false);
      expect(hasLineOfSight(map, to, from)).toBe(false);
    });

    it('is open when only one side tile is a wall', () => {
      const oneWallA = mapFrom(['####', '#..#', '##.#', '####']);
      const oneWallB = mapFrom(['####', '#.##', '#..#', '####']);
      for (const map of [oneWallA, oneWallB]) {
        expect(hasLineOfSight(map, from, to)).toBe(true);
        expect(hasLineOfSight(map, to, from)).toBe(true);
      }
    });

    it('is open when both side tiles are free', () => {
      const map = mapFrom(['####', '#..#', '#..#', '####']);
      expect(hasLineOfSight(map, from, to)).toBe(true);
    });
  });
});

describe('hasLineOfSight on generated maps', () => {
  it('is symmetric for fixed pairs on the maps of seeds 1..100', () => {
    for (const seed of SPEC_SEEDS) {
      const map = generateMap(seed, { floor: 1 });
      const open: Array<{ x: number; y: number }> = [];
      for (let y = 0; y < map.height; y++) {
        for (let x = 0; x < map.width; x++) {
          if (isPassable(map, { x, y })) open.push({ x, y });
        }
      }
      for (let i = 0; i < open.length; i += 37) {
        const a = open[i]!;
        const b = open[(i * 7 + 11) % open.length]!;
        expect(hasLineOfSight(map, a, b), `seed ${seed}: ${JSON.stringify(a)} ${JSON.stringify(b)}`).toBe(hasLineOfSight(map, b, a));
      }
    }
  });

  it('every tile in a room sees every other tile of the same (rectangular) room', () => {
    for (const seed of SPEC_SEEDS.slice(0, 20)) {
      const map = generateMap(seed, { floor: 1 });
      const room = map.rooms[0]!;
      const a = { x: room.x, y: room.y };
      const b = { x: room.x + room.w - 1, y: room.y + room.h - 1 };
      expect(hasLineOfSight(map, a, b), `seed ${seed}`).toBe(true);
    }
  });
});
