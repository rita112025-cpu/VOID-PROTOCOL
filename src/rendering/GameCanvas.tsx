import { useEffect, useRef, type MouseEvent } from 'react';
import type { GameState } from '../core/GameState';
import type { Position } from '../core/geometry';
import { effectsBetween, flashAllowed, frameAt, hasFlash } from './animation';
import { tileFromPoint } from './canvasInput';
import { TILE_SIZE, drawGame } from './MapRenderer';

interface GameCanvasProps {
  state: GameState;
  /** Called with the map tile under a click (never for clicks outside the map). */
  onTileClick?: (tile: Position) => void;
}

function prefersReducedMotion(): boolean {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function GameCanvas({ state, onTileClick }: GameCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  /** The state drawn before this one; null at first, so an opened game is shown without effects. */
  const drawnRef = useRef<GameState | null>(null);
  const flashesRef = useRef<number[]>([]);
  const width = state.map.width * TILE_SIZE;
  const height = state.map.height * TILE_SIZE;

  useEffect(() => {
    const ctx = canvasRef.current?.getContext('2d');
    if (!ctx) return;
    const before = drawnRef.current;
    drawnRef.current = state;
    const effects = before === null || prefersReducedMotion() ? null : effectsBetween(before, state);
    if (effects === null) {
      drawGame(ctx, state);
      return;
    }
    const start = performance.now();
    const mayFlash = hasFlash(effects) && flashAllowed(flashesRef.current, start);
    if (mayFlash) flashesRef.current = [...flashesRef.current.filter((time) => start - time < 1000), start];
    let request = 0;
    const paint = (now: number): void => {
      const frame = frameAt(effects, now - start, mayFlash);
      drawGame(ctx, state, frame);
      if (frame !== null) request = requestAnimationFrame(paint);
    };
    paint(start);
    // The next action cancels what is left and starts from the finished state.
    return () => cancelAnimationFrame(request);
  }, [state]);

  const handleClick = (event: MouseEvent<HTMLCanvasElement>): void => {
    const canvas = event.currentTarget;
    const rect = canvas.getBoundingClientRect();
    // The drawn bitmap is the content box: inside the border, and scaled by CSS to clientWidth x clientHeight.
    const tile = tileFromPoint(
      event.clientX,
      event.clientY,
      { left: rect.left + canvas.clientLeft, top: rect.top + canvas.clientTop, width: canvas.clientWidth, height: canvas.clientHeight },
      state.map.width,
      state.map.height,
    );
    if (tile) onTileClick?.(tile);
  };

  return (
    <canvas
      ref={canvasRef}
      width={width}
      height={height}
      data-testid="game-canvas"
      aria-label={`第 ${state.floor} 層地圖`}
      onClick={handleClick}
      className="block h-auto max-h-[calc(100vh-7rem)] w-auto max-w-full rounded border border-cyan-900/60 shadow-[0_0_24px_rgba(34,211,238,0.12)]"
    />
  );
}
