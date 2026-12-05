import type { GameState } from '../core/GameState';
import { manhattan, samePosition, type Position } from '../core/geometry';
import { SEARCH_TURNS } from '../data/enemies';
import type { Enemy, EnemyAiState } from '../entities/Enemy';
import { getTile, inBounds, tileIndex, type GameMap } from '../world/GameMap';
import { hasLineOfSight } from '../world/LineOfSight';
import { distanceField, findPath } from '../world/Pathfinding';

/**
 * Enemy decision making. Everything here is a pure function of the state it is
 * given (nothing is mutated, no randomness: ties are always broken by the fixed
 * direction order of the pathfinder), so the same state always gives the same plan.
 */

/** The player counts as badly hurt at or below 35% health (whole-number arithmetic, no floats). */
export function isLowHealth(hp: number, maxHp: number): boolean {
  return hp * 100 <= maxHp * 35;
}

/** Whether `enemy` notices the player from where it stands. */
export function perceivesPlayer(state: GameState, enemy: Enemy): boolean {
  const { map, player } = state;
  if (enemy.senseMode === 'sight') {
    return (
      manhattan(enemy.position, player.position) <= enemy.senseRange &&
      hasLineOfSight(map, enemy.position, player.position)
    );
  }
  // 'path': walking distance, walls only, no line of sight needed.
  const walking = distanceField(map, enemy.position)[tileIndex(map, player.position)] ?? -1;
  return walking >= 0 && walking <= enemy.senseRange;
}

/**
 * A fast "is this tile held by someone" check: a set of tile indices, because
 * pathfinding asks about thousands of tiles. Positions outside the map are
 * never occupied (`tileIndex` alone would fold, say, (-1, 1) onto a real tile).
 */
export function occupancyTester(map: GameMap, positions: readonly Position[]): (pos: Position) => boolean {
  const taken = new Set<number>(positions.filter((pos) => inBounds(map, pos)).map((pos) => tileIndex(map, pos)));
  return (pos) => inBounds(map, pos) && taken.has(tileIndex(map, pos));
}

export interface EnemyPlan {
  aiState: EnemyAiState;
  lastSeen: Position | null;
  searchTurnsLeft: number;
  /** Tiles walked this phase, in order; empty when the enemy stays where it is. */
  steps: Position[];
  attack: boolean;
  /** The enemy went from idle to chase this phase (worth one log line). */
  noticed: boolean;
}

/**
 * What `enemy` does this phase, given the current state (earlier enemies have
 * already acted). Order of business:
 *  1. perceive the player and update the idle / chase / search state;
 *  2. a searching enemy that already stood on its last-seen spot counts down,
 *     and gives up (back to idle) when the count reaches 0;
 *  3. unless already in attack range or arrived, walk toward `lastSeen`
 *     (at most `speed` tiles, stopping as soon as it is in range or arrived);
 *  4. attack if it can (cooldown over) and the player is in range.
 */
export function planEnemyAction(state: GameState, enemy: Enemy): EnemyPlan {
  const { map, player } = state;
  const others = state.enemies.filter((other) => other.id !== enemy.id);
  const occupied = occupancyTester(map, [player.position, ...others.map((other) => other.position)]);
  const isExit = (pos: Position): boolean => getTile(map, pos) === 'exit';
  const low = isLowHealth(player.stats.hp, player.stats.maxHp);
  const sees = perceivesPlayer(state, enemy);

  // 1. State machine.
  let aiState = enemy.aiState;
  let lastSeen = enemy.lastSeen;
  let searchTurnsLeft = enemy.searchTurnsLeft;
  let noticed = false;
  const wasSearching = enemy.aiState === 'search';

  const idle = (): EnemyPlan => ({ aiState: 'idle', lastSeen: null, searchTurnsLeft: 0, steps: [], attack: false, noticed: false });

  if (aiState === 'idle') {
    if (!sees) return idle();
    aiState = 'chase';
    lastSeen = { ...player.position };
    searchTurnsLeft = 0;
    noticed = true;
  } else if (aiState === 'chase') {
    if (sees) {
      lastSeen = { ...player.position };
    } else if (!low) {
      aiState = 'search';
      searchTurnsLeft = SEARCH_TURNS;
    }
    // Unseen and the player is badly hurt: keep chasing, remembering the old spot only.
  } else if (sees) {
    aiState = 'chase';
    lastSeen = { ...player.position };
    searchTurnsLeft = 0;
  } else if (low) {
    aiState = 'chase';
    searchTurnsLeft = 0;
  }

  // A non-idle enemy must remember where to go; without it there is nothing to do.
  if (lastSeen === null) return idle();
  const goal: Position = lastSeen;

  /** On the remembered spot, or next to it when the enemy cannot step onto it (the exit, or someone standing there). */
  const arrivedAt = (pos: Position): boolean =>
    samePosition(pos, goal) || (manhattan(pos, goal) === 1 && (isExit(goal) || occupied(goal)));

  // 2. Search countdown: only for an enemy that was already searching and is already there.
  if (wasSearching && aiState === 'search' && arrivedAt(enemy.position)) {
    searchTurnsLeft -= 1;
    if (searchTurnsLeft <= 0) return idle();
  }

  const inRangeAt = (pos: Position): boolean =>
    manhattan(pos, player.position) <= enemy.range && (enemy.range === 1 || hasLineOfSight(map, pos, player.position));

  // 3. Movement, one tile at a time so it can stop the moment it is in range or arrived.
  const steps: Position[] = [];
  let at = enemy.position;
  if (!inRangeAt(at) && !arrivedAt(at)) {
    const blockedByUnitOrExit = (pos: Position): boolean => occupied(pos) || isExit(pos);
    const goalUnenterable = isExit(goal) || occupied(goal);
    // Prefer a route around the other units; if none exists, take the wall-only route and wait behind whoever is in the way.
    let path = findPath(map, at, goal, blockedByUnitOrExit) ?? findPath(map, at, goal, isExit);
    if (path && goalUnenterable) path = path.slice(0, -1);
    for (const next of path ?? []) {
      if (steps.length >= enemy.speed || inRangeAt(at) || arrivedAt(at)) break;
      if (occupied(next) || isExit(next)) break;
      steps.push(next);
      at = next;
    }
  }

  // 4. Attack.
  const attack = enemy.cooldownLeft === 0 && inRangeAt(at);
  if (attack) {
    aiState = 'chase';
    lastSeen = { ...player.position };
    searchTurnsLeft = 0;
  }
  return { aiState, lastSeen, searchTurnsLeft, steps, attack, noticed };
}
