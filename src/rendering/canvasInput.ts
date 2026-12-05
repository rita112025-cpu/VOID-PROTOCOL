import type { Position } from '../core/geometry';

/**
 * The canvas content area in page coordinates: left/top of the drawn bitmap
 * (inside any border) and its size as displayed, which differs from the bitmap
 * size whenever CSS scales the canvas.
 */
export interface CanvasBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * Which map tile a pointer position falls on, or null when it is outside the
 * drawn map. Pure arithmetic so it can be tested without a browser; callers
 * build `box` from `getBoundingClientRect()` plus `clientLeft`/`clientTop`
 * (the border) and `clientWidth`/`clientHeight` (the content size).
 */
export function tileFromPoint(
  clientX: number,
  clientY: number,
  box: CanvasBox,
  mapWidth: number,
  mapHeight: number,
): Position | null {
  if (box.width <= 0 || box.height <= 0) return null;
  const fx = (clientX - box.left) / box.width;
  const fy = (clientY - box.top) / box.height;
  if (fx < 0 || fy < 0 || fx >= 1 || fy >= 1) return null;
  return { x: Math.floor(fx * mapWidth), y: Math.floor(fy * mapHeight) };
}
