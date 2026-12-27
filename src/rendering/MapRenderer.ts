import { enemyIsInRange } from '../combat/targeting';
import type { GameState } from '../core/GameState';
import type { Position } from '../core/geometry';
import type { FigureId, Frame } from './animation';
import { bossOverlay } from './bossOverlays';
import { phaseLabelSide } from './phaseLabel';
import { groundItemMarks, type GroundMark, type MarkCategory } from './groundItemMarks';
import type { AnyEnemyKind } from '../data/enemies';
import type { Enemy, EnemyAiState } from '../entities/Enemy';
import { roomAt, type RoomType } from '../world/GameMap';

export const TILE_SIZE = 20;

/** One letter per kind, so enemies can be told apart without relying on colour. */
export const ENEMY_LETTER: Readonly<Record<AnyEnemyKind, string>> = {
  drone: 'D',
  robot: 'R',
  mutant: 'M',
  hunter: 'H',
  guardian: 'G',
  overseer: 'O',
};

export const ENEMY_COLOR: Readonly<Record<AnyEnemyKind, string>> = {
  drone: '#e879f9',
  robot: '#fb7185',
  mutant: '#a3e635',
  hunter: '#fb923c',
  // Provisional colours; the final look of the Phase 4 enemies comes with the screens (step 5).
  guardian: '#facc15',
  overseer: '#f43f5e',
};

/** Outline colour by what the enemy is doing. */
const STATE_OUTLINE: Readonly<Record<EnemyAiState, string>> = {
  idle: '#64748b',
  chase: '#ef4444',
  search: '#f59e0b',
};

export const COLORS = {
  background: '#05080d',
  wall: '#0b1220',
  wallEdge: '#1b2a3a',
  floor: '#122030',
  corridor: '#0f1a26',
  grid: 'rgba(56, 189, 248, 0.06)',
  exit: '#2dd4bf',
  exitLocked: '#f43f5e',
  player: '#22d3ee',
  playerGlow: 'rgba(34, 211, 238, 0.35)',
} as const;

/** Subtle tint per room type so the player can read the floor layout. */
export const ROOM_TINT: Readonly<Record<RoomType, string>> = {
  start: '#12303a',
  exit: '#123a34',
  enemy: '#2a1c18',
  supply: '#15301f',
  event: '#241a36',
  boss: '#3a1218',
  empty: COLORS.floor,
};

/** Colour per kind of item lying on the floor: consumables green, weapons orange, armor blue, chips pink. */
export const ITEM_COLOR: Readonly<Record<MarkCategory, string>> = {
  consumable: '#34d399',
  weapon: '#fb923c',
  armor: '#38bdf8',
  chip: '#e879f9',
};

/** A small square per tile with items (the colour of the one picked up first), with the count when several. */
function drawGroundMark(ctx: CanvasRenderingContext2D, mark: GroundMark): void {
  const size = TILE_SIZE * 0.36;
  const cx = mark.position.x * TILE_SIZE + TILE_SIZE / 2;
  const cy = mark.position.y * TILE_SIZE + TILE_SIZE / 2;
  ctx.fillStyle = ITEM_COLOR[mark.category];
  ctx.fillRect(cx - size / 2, cy - size / 2, size, size);
  ctx.strokeStyle = 'rgba(5, 8, 13, 0.9)';
  ctx.strokeRect(cx - size / 2 + 0.5, cy - size / 2 + 0.5, size - 1, size - 1);
  if (mark.count > 1) {
    ctx.fillStyle = '#f8fafc';
    ctx.font = `bold ${Math.round(TILE_SIZE * 0.4)}px monospace`;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'bottom';
    ctx.fillText(String(mark.count), mark.position.x * TILE_SIZE + TILE_SIZE - 1, mark.position.y * TILE_SIZE + TILE_SIZE);
  }
}

/** Draws the state; with a frame, as it looks part of the way through the effects that led to it. */
export function drawGame(ctx: CanvasRenderingContext2D, state: GameState, frame: Frame | null = null): void {
  const { map, player } = state;
  const shownAt = (figure: FigureId, position: Position): Position => frame?.positions.get(figure) ?? position;
  const flashOf = (figure: FigureId): number => (frame !== null && frame.flashing.has(figure) ? frame.flash : 0);
  ctx.fillStyle = COLORS.background;
  ctx.fillRect(0, 0, map.width * TILE_SIZE, map.height * TILE_SIZE);

  for (let y = 0; y < map.height; y++) {
    for (let x = 0; x < map.width; x++) {
      const tile = map.tiles[y * map.width + x];
      const px = x * TILE_SIZE;
      const py = y * TILE_SIZE;
      if (tile === 'wall') {
        ctx.fillStyle = COLORS.wall;
        ctx.fillRect(px, py, TILE_SIZE, TILE_SIZE);
        continue;
      }
      const room = roomAt(map, { x, y });
      ctx.fillStyle = room ? ROOM_TINT[room.type] : COLORS.corridor;
      ctx.fillRect(px, py, TILE_SIZE, TILE_SIZE);
      ctx.strokeStyle = COLORS.grid;
      ctx.strokeRect(px + 0.5, py + 0.5, TILE_SIZE - 1, TILE_SIZE - 1);
      if (tile === 'exit') {
        drawExit(ctx, px, py, state.floorBossDefeated);
      }
    }
  }
  drawWallEdges(ctx, state);
  for (const mark of groundItemMarks(state)) drawGroundMark(ctx, mark);
  drawBossOverlays(ctx, state, frame?.lockAlpha ?? 1);
  if (frame !== null && frame.flash > 0) drawBlast(ctx, frame);

  const canStrike = state.status === 'playing' && player.attacksLeft > 0;
  for (const enemy of state.enemies) {
    const reachable = canStrike && enemyIsInRange(state, enemy);
    drawEnemy(ctx, { ...enemy, position: shownAt(enemy.id, enemy.position) }, reachable, flashOf(enemy.id));
  }

  const at = shownAt('player', player.position);
  const cx = at.x * TILE_SIZE + TILE_SIZE / 2;
  const cy = at.y * TILE_SIZE + TILE_SIZE / 2;
  ctx.fillStyle = state.status === 'lost' ? 'rgba(239, 68, 68, 0.4)' : COLORS.playerGlow;
  ctx.beginPath();
  ctx.arc(cx, cy, TILE_SIZE * 0.6, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = state.status === 'lost' ? '#94a3b8' : COLORS.player;
  ctx.beginPath();
  ctx.arc(cx, cy, TILE_SIZE * 0.32, 0, Math.PI * 2);
  ctx.fill();
  drawFlash(ctx, flashOf('player'));

  // Labels come after every figure, so nothing on a neighbouring tile can cover them.
  for (const enemy of state.enemies) {
    if (enemy.kind === 'guardian' && enemy.guard?.active === true) drawGuardStance(ctx, { ...enemy, position: shownAt(enemy.id, enemy.position) });
  }
  drawBossLabels(ctx, state);
  if (frame !== null) drawDamageNumbers(ctx, state, frame);

  if (state.status === 'lost') {
    ctx.fillStyle = 'rgba(5, 8, 13, 0.55)';
    ctx.fillRect(0, 0, map.width * TILE_SIZE, map.height * TILE_SIZE);
  }
}

/** Whitens the shape just traced and filled. */
function drawFlash(ctx: CanvasRenderingContext2D, strength: number): void {
  if (strength <= 0) return;
  ctx.fillStyle = `rgba(255, 255, 255, ${strength.toFixed(3)})`;
  ctx.fill();
}

/** The blast going off: brightest at once, then fading. */
function drawBlast(ctx: CanvasRenderingContext2D, frame: Frame): void {
  ctx.fillStyle = `rgba(255, 237, 213, ${(frame.flash * 0.7).toFixed(3)})`;
  for (const tile of frame.blast) ctx.fillRect(tile.x * TILE_SIZE, tile.y * TILE_SIZE, TILE_SIZE, TILE_SIZE);
}

/** HP lost, moving away from the figure that lost it: upwards, or downwards from a boss with its phase label above. */
function drawDamageNumbers(ctx: CanvasRenderingContext2D, state: GameState, frame: Frame): void {
  const boss = bossOverlay(state);
  const labelAbove = boss !== null && phaseLabelSide(state, boss.position) === 'above';
  ctx.font = 'bold 14px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineWidth = 3;
  for (const { figure, position, amount, alpha, rise } of frame.numbers) {
    const x = position.x * TILE_SIZE + TILE_SIZE / 2;
    const below = labelAbove && figure === state.boss?.enemyId;
    const y = position.y * TILE_SIZE + (below ? TILE_SIZE + 6 + rise * 10 : -4 - rise * 10);
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = LABEL_DARK;
    ctx.strokeText(`-${amount}`, x, y);
    ctx.fillStyle = figure === 'player' ? '#fca5a5' : LABEL_LIGHT;
    ctx.fillText(`-${amount}`, x, y);
  }
  ctx.globalAlpha = 1;
  ctx.lineWidth = 1;
}

/** Body outline per kind: Drone diamond, Robot square, Mutant triangle, anything else (Hunter for now) a circle. */
function traceBody(ctx: CanvasRenderingContext2D, kind: AnyEnemyKind, cx: number, cy: number, r: number): void {
  ctx.beginPath();
  if (kind === 'drone') {
    ctx.moveTo(cx, cy - r);
    ctx.lineTo(cx + r, cy);
    ctx.lineTo(cx, cy + r);
    ctx.lineTo(cx - r, cy);
    ctx.closePath();
  } else if (kind === 'robot') {
    ctx.rect(cx - r * 0.85, cy - r * 0.85, r * 1.7, r * 1.7);
  } else if (kind === 'mutant') {
    ctx.moveTo(cx, cy - r);
    ctx.lineTo(cx + r, cy + r * 0.85);
    ctx.lineTo(cx - r, cy + r * 0.85);
    ctx.closePath();
  } else {
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
  }
}

/** The boss lock, blast rings and shield ring, under the enemies but over the floor. */
function drawBossOverlays(ctx: CanvasRenderingContext2D, state: GameState, lockAlpha: number): void {
  const overlay = bossOverlay(state);
  if (overlay === null) return;
  if (overlay.blast !== null) {
    for (const tile of overlay.blast.inner) {
      ctx.fillStyle = 'rgba(239, 68, 68, 0.35)';
      ctx.fillRect(tile.x * TILE_SIZE, tile.y * TILE_SIZE, TILE_SIZE, TILE_SIZE);
    }
    for (const tile of overlay.blast.outer) {
      ctx.fillStyle = 'rgba(245, 158, 11, 0.25)';
      ctx.fillRect(tile.x * TILE_SIZE, tile.y * TILE_SIZE, TILE_SIZE, TILE_SIZE);
    }
  }
  if (overlay.telegraph !== null) {
    ctx.globalAlpha = lockAlpha;
    for (const tile of overlay.telegraph) {
      ctx.fillStyle = 'rgba(239, 68, 68, 0.3)';
      ctx.fillRect(tile.x * TILE_SIZE, tile.y * TILE_SIZE, TILE_SIZE, TILE_SIZE);
      ctx.strokeStyle = '#ef4444';
      ctx.lineWidth = 1;
      ctx.strokeRect(tile.x * TILE_SIZE + 0.5, tile.y * TILE_SIZE + 0.5, TILE_SIZE - 1, TILE_SIZE - 1);
    }
    ctx.globalAlpha = 1;
  }
  if (overlay.shielded) {
    ctx.strokeStyle = '#f43f5e';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(
      overlay.position.x * TILE_SIZE + TILE_SIZE / 2,
      overlay.position.y * TILE_SIZE + TILE_SIZE / 2,
      TILE_SIZE * 0.62,
      0,
      Math.PI * 2,
    );
    ctx.stroke();
    ctx.lineWidth = 1;
  }
}

function drawEnemy(ctx: CanvasRenderingContext2D, enemy: Enemy, reachable: boolean, flash: number): void {
  const px = enemy.position.x * TILE_SIZE;
  const py = enemy.position.y * TILE_SIZE;
  const cx = px + TILE_SIZE / 2;
  const cy = py + TILE_SIZE / 2 + 1;
  const r = TILE_SIZE * 0.4;

  if (reachable) {
    ctx.strokeStyle = COLORS.player;
    ctx.setLineDash([3, 2]);
    ctx.strokeRect(px + 0.5, py + 0.5, TILE_SIZE - 1, TILE_SIZE - 1);
    ctx.setLineDash([]);
  }

  traceBody(ctx, enemy.kind, cx, cy, r);
  ctx.fillStyle = ENEMY_COLOR[enemy.kind];
  ctx.fill();
  drawFlash(ctx, flash);
  ctx.strokeStyle = STATE_OUTLINE[enemy.aiState];
  ctx.lineWidth = enemy.aiState === 'idle' ? 1 : 2;
  if (enemy.aiState === 'search') ctx.setLineDash([3, 2]);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.lineWidth = 1;

  ctx.fillStyle = '#05080d';
  ctx.font = 'bold 10px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(ENEMY_LETTER[enemy.kind], cx, cy + 1);

  // Health bar along the top edge of the tile.
  const ratio = Math.max(0, Math.min(1, enemy.hp / enemy.maxHp));
  ctx.fillStyle = '#0b1220';
  ctx.fillRect(px + 2, py + 1, TILE_SIZE - 4, 3);
  ctx.fillStyle = ratio > 0.5 ? '#22c55e' : ratio > 0.25 ? '#f59e0b' : '#ef4444';
  ctx.fillRect(px + 2, py + 1, Math.max(1, Math.round((TILE_SIZE - 4) * ratio)), 3);
}

const LABEL_DARK = '#05080d';
const LABEL_LIGHT = '#f8fafc';

/**
 * A Guardian in its defensive stance: a light outline cased in dark, readable on
 * the Guardian's yellow and on the floor, plus a 防 badge on the lower right
 * corner. Both stay clear of the health bar (top 4 px) and the letter G.
 */
function drawGuardStance(ctx: CanvasRenderingContext2D, enemy: Enemy): void {
  const px = enemy.position.x * TILE_SIZE;
  const py = enemy.position.y * TILE_SIZE;
  ctx.strokeStyle = LABEL_DARK;
  ctx.lineWidth = 3;
  ctx.strokeRect(px + 2.5, py + 6, TILE_SIZE - 5, TILE_SIZE - 8);
  ctx.strokeStyle = LABEL_LIGHT;
  ctx.lineWidth = 1;
  ctx.strokeRect(px + 2.5, py + 6, TILE_SIZE - 5, TILE_SIZE - 8);

  ctx.fillStyle = LABEL_DARK;
  ctx.fillRect(px + TILE_SIZE - 5, py + TILE_SIZE - 10, 12, 11);
  ctx.fillStyle = LABEL_LIGHT;
  ctx.font = 'bold 10px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('防', px + TILE_SIZE + 1, py + TILE_SIZE - 4);
}

/** The overseer's phase beside its tile, and the phase 3 overload countdown as a badge off its right edge. */
function drawBossLabels(ctx: CanvasRenderingContext2D, state: GameState): void {
  const overlay = bossOverlay(state);
  if (overlay === null) return;
  const px = overlay.position.x * TILE_SIZE;
  const py = overlay.position.y * TILE_SIZE;
  const cx = px + TILE_SIZE / 2;
  const labelY = phaseLabelSide(state, overlay.position) === 'above' ? py - 8 : py + TILE_SIZE + 8;
  ctx.fillStyle = 'rgba(5, 8, 13, 0.85)';
  ctx.fillRect(cx - 21, labelY - 6, 42, 12);
  ctx.fillStyle = '#fda4af';
  ctx.font = 'bold 9px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(`第${overlay.phase}階段`, cx, labelY);

  if (overlay.phase === 3 && overlay.overloadTimer > 0) {
    const bx = px + TILE_SIZE + 1;
    const by = py + TILE_SIZE - 6;
    ctx.fillStyle = '#f59e0b';
    ctx.beginPath();
    ctx.arc(bx, by, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = LABEL_DARK;
    ctx.fillText(String(overlay.overloadTimer), bx, by + 1);
  }
}

function drawExit(ctx: CanvasRenderingContext2D, px: number, py: number, unlocked: boolean): void {
  ctx.strokeStyle = unlocked ? COLORS.exit : COLORS.exitLocked;
  ctx.lineWidth = 2;
  ctx.strokeRect(px + 3, py + 3, TILE_SIZE - 6, TILE_SIZE - 6);
  ctx.beginPath();
  ctx.moveTo(px + TILE_SIZE / 2, py + 5);
  ctx.lineTo(px + TILE_SIZE / 2, py + TILE_SIZE - 5);
  ctx.moveTo(px + 5, py + TILE_SIZE / 2);
  ctx.lineTo(px + TILE_SIZE - 5, py + TILE_SIZE / 2);
  ctx.stroke();
  ctx.lineWidth = 1;
}

/** Thin outline on wall tiles that touch walkable space, for a cleaner silhouette. */
function drawWallEdges(ctx: CanvasRenderingContext2D, state: GameState): void {
  const { map } = state;
  const walkable = (x: number, y: number): boolean =>
    x >= 0 && y >= 0 && x < map.width && y < map.height && map.tiles[y * map.width + x] !== 'wall';
  ctx.fillStyle = COLORS.wallEdge;
  for (let y = 0; y < map.height; y++) {
    for (let x = 0; x < map.width; x++) {
      if (walkable(x, y)) continue;
      const px = x * TILE_SIZE;
      const py = y * TILE_SIZE;
      if (walkable(x, y + 1)) ctx.fillRect(px, py + TILE_SIZE - 2, TILE_SIZE, 2);
      if (walkable(x, y - 1)) ctx.fillRect(px, py, TILE_SIZE, 2);
      if (walkable(x + 1, y)) ctx.fillRect(px + TILE_SIZE - 2, py, 2, TILE_SIZE);
      if (walkable(x - 1, y)) ctx.fillRect(px, py, 2, TILE_SIZE);
    }
  }
}
