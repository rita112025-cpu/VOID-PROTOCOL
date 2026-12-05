import { describe, expect, it } from 'vitest';
import { tileFromPoint, type CanvasBox } from '../src/rendering/canvasInput';

const MAP_W = 48;
const MAP_H = 32;
/** Content area of a 960 × 640 bitmap shown at its natural size, with its top-left at (100, 50). */
const natural: CanvasBox = { left: 100, top: 50, width: 960, height: 640 };

describe('tileFromPoint', () => {
  it('maps the corners and tile boundaries (20 px per tile at natural size)', () => {
    expect(tileFromPoint(100, 50, natural, MAP_W, MAP_H)).toEqual({ x: 0, y: 0 });
    expect(tileFromPoint(119, 69, natural, MAP_W, MAP_H)).toEqual({ x: 0, y: 0 });
    expect(tileFromPoint(120, 70, natural, MAP_W, MAP_H)).toEqual({ x: 1, y: 1 });
    expect(tileFromPoint(1059, 689, natural, MAP_W, MAP_H)).toEqual({ x: 47, y: 31 });
  });

  it('returns null just outside the drawn map on every side', () => {
    expect(tileFromPoint(99, 100, natural, MAP_W, MAP_H)).toBeNull();
    expect(tileFromPoint(100, 49, natural, MAP_W, MAP_H)).toBeNull();
    expect(tileFromPoint(1060, 100, natural, MAP_W, MAP_H)).toBeNull();
    expect(tileFromPoint(100, 690, natural, MAP_W, MAP_H)).toBeNull();
  });

  it('follows CSS scaling: at half size a tile is 10 px', () => {
    const half: CanvasBox = { left: 100, top: 50, width: 480, height: 320 };
    expect(tileFromPoint(125, 65, half, MAP_W, MAP_H)).toEqual({ x: 2, y: 1 });
    expect(tileFromPoint(579, 369, half, MAP_W, MAP_H)).toEqual({ x: 47, y: 31 });
    expect(tileFromPoint(580, 100, half, MAP_W, MAP_H)).toBeNull();
  });

  it('works when the width and height are scaled differently', () => {
    const stretched: CanvasBox = { left: 0, top: 0, width: 480, height: 640 };
    expect(tileFromPoint(95, 39, stretched, MAP_W, MAP_H)).toEqual({ x: 9, y: 1 });
  });

  it('a 1 px border shifts the content area: using the outer rect would click the wrong tile', () => {
    // The element's outer rect starts at x = 100 and has a 1 px border, so the bitmap starts at x = 101.
    const outerRectLeft = 100;
    const border = 1;
    const correct: CanvasBox = { left: outerRectLeft + border, top: 50 + border, width: 960, height: 640 };
    const ignoringBorder: CanvasBox = { left: outerRectLeft, top: 50, width: 960, height: 640 };
    // Tile 0 ends at x = 121. One pixel inside it (x = 120) is tile 0; one pixel past it (x = 122) is tile 1.
    expect(tileFromPoint(120, 60, correct, MAP_W, MAP_H)).toEqual({ x: 0, y: 0 });
    expect(tileFromPoint(122, 60, correct, MAP_W, MAP_H)).toEqual({ x: 1, y: 0 });
    // Ignoring the border puts that boundary at x = 120, so the same click lands one tile to the right.
    expect(tileFromPoint(120, 60, ignoringBorder, MAP_W, MAP_H)).toEqual({ x: 1, y: 0 });
    // The border itself is not part of the map.
    expect(tileFromPoint(100, 60, correct, MAP_W, MAP_H)).toBeNull();
  });

  it('returns null for an empty box instead of dividing by zero', () => {
    expect(tileFromPoint(10, 10, { left: 0, top: 0, width: 0, height: 0 }, MAP_W, MAP_H)).toBeNull();
  });
});
