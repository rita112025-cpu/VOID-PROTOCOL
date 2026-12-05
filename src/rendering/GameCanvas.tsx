import { useEffect, useRef, type MouseEvent } from 'react';
import type { GameState } from '../core/GameState';
import type { Position } from '../core/geometry';
import { tileFromPoint } from './canvasInput';
import { TILE_SIZE, drawGame } from './MapRenderer';

interface GameCanvasProps {
  state: GameState;
  /** Called with the map tile under a click (never for clicks outside the map). */
  onTileClick?: (tile: Position) => void;
}

export function GameCanvas({ state, onTileClick }: GameCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const width = state.map.width * TILE_SIZE;
  const height = state.map.height * TILE_SIZE;

  useEffect(() => {
    const ctx = canvasRef.current?.getContext('2d');
    if (ctx) drawGame(ctx, state);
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
