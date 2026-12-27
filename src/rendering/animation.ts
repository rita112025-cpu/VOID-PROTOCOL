import type { GameState } from '../core/GameState';
import { samePosition, type Position } from '../core/geometry';
import { bossOverlay } from './bossOverlays';

/** Sliding, flashing and the boss effects. Never waited for: the next action simply replaces them. */
export const EFFECT_MS = 150;
/** Damage numbers stay longer, or nobody could read them. */
export const NUMBER_MS = 600;
/** Limit for flashing content (WCAG 2.3.1). */
export const MAX_FLASHES_PER_SECOND = 3;

/** An enemy id, or the player. */
export type FigureId = number | 'player';

export interface Hit {
  figure: FigureId;
  /** Where the figure stands now, or stood when it fell. */
  position: Position;
  /** HP lost in the whole action, however many blows that took. */
  amount: number;
}

/** What to show between two states. Derived from the states alone, never from the log. */
export interface MapEffects {
  slides: Array<{ figure: FigureId; from: Position; to: Position }>;
  hits: Hit[];
  /** The boss locked new tiles. */
  lock: boolean;
  /** Tiles of a blast that just went off. */
  blast: Position[];
}

function isNewLock(before: GameState, after: GameState): boolean {
  const tiles = after.boss?.telegraph ?? null;
  if (tiles === null) return false;
  const old = before.boss?.telegraph ?? [];
  return tiles.length !== old.length || tiles.some((tile, i) => !samePosition(tile, old[i]!));
}

/** The rings that warned of the blast, when this action set it off. */
function detonatedTiles(before: GameState, after: GameState): Position[] {
  const warned = bossOverlay(before)?.blast ?? null;
  // While the boss lives, the countdown only leaves 1 by going off and starting over.
  if (warned === null || after.boss === null || after.boss.overloadTimer <= 1) return [];
  return [...warned.inner, ...warned.outer];
}

/** What changed on the map from `before` to `after`, or null when there is nothing to animate. */
export function effectsBetween(before: GameState, after: GameState): MapEffects | null {
  if (before === after || before.floor !== after.floor || before.seed !== after.seed) return null;
  const slides: MapEffects['slides'] = [];
  const hits: Hit[] = [];
  const compare = (figure: FigureId, from: Position, to: Position, lost: number): void => {
    if (!samePosition(from, to)) slides.push({ figure, from, to });
    if (lost > 0) hits.push({ figure, position: to, amount: lost });
  };

  const survivors = new Map(after.enemies.map((enemy) => [enemy.id, enemy]));
  const bossFell = before.bossEncounter !== 'defeated' && after.bossEncounter === 'defeated';
  for (const enemy of before.enemies) {
    const now = survivors.get(enemy.id);
    if (now !== undefined) compare(enemy.id, enemy.position, now.position, enemy.hp - now.hp);
    // Summons vanish together with the boss; nobody hit them.
    else if (!(bossFell && enemy.summoned)) hits.push({ figure: enemy.id, position: enemy.position, amount: enemy.hp });
  }
  compare('player', before.player.position, after.player.position, before.player.stats.hp - after.player.stats.hp);

  const effects: MapEffects = { slides, hits, lock: isNewLock(before, after), blast: detonatedTiles(before, after) };
  return slides.length > 0 || hits.length > 0 || effects.lock || effects.blast.length > 0 ? effects : null;
}

/** One moment of the effects, ready to draw. Positions are in tiles and may lie between two. */
export interface Frame {
  positions: ReadonlyMap<FigureId, Position>;
  flashing: ReadonlySet<FigureId>;
  /** 1 at the start of a flash, 0 once it is over. */
  flash: number;
  numbers: ReadonlyArray<{ figure: FigureId; position: Position; amount: number; alpha: number; rise: number }>;
  /** Opacity of the boss lock. */
  lockAlpha: number;
  blast: readonly Position[];
}

/** The effects `elapsed` milliseconds in, or null once they are over: then the plain state is all there is to draw. */
export function frameAt(effects: MapEffects, elapsed: number, mayFlash: boolean): Frame | null {
  const time = Math.max(0, elapsed);
  if (time >= (effects.hits.length > 0 ? NUMBER_MS : EFFECT_MS)) return null;
  const progress = Math.min(1, time / EFFECT_MS);
  const eased = 1 - (1 - progress) ** 2;
  const flash = mayFlash ? 1 - progress : 0;
  const numberProgress = time / NUMBER_MS;
  return {
    positions: new Map(
      effects.slides.map(({ figure, from, to }) => [figure, { x: from.x + (to.x - from.x) * eased, y: from.y + (to.y - from.y) * eased }]),
    ),
    flashing: new Set(effects.hits.map((hit) => hit.figure)),
    flash,
    numbers: effects.hits.map((hit) => ({
      ...hit,
      // Fully visible for the first half, then fading.
      alpha: Math.min(1, 2 * (1 - numberProgress)),
      rise: numberProgress,
    })),
    lockAlpha: effects.lock ? progress : 1,
    blast: effects.blast,
  };
}

/** True when these effects light something up, which `flashAllowed` must agree to first. */
export function hasFlash(effects: MapEffects): boolean {
  return effects.hits.length > 0 || effects.blast.length > 0;
}

/** Whether another flash may start at `now`, given when the earlier ones started. */
export function flashAllowed(earlier: readonly number[], now: number): boolean {
  return earlier.filter((start) => now - start < 1000).length < MAX_FLASHES_PER_SECOND;
}
