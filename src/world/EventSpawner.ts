import type { FloorEvent } from '../core/GameState';
import { RandomGenerator } from '../core/RandomGenerator';
import { EVENT_KINDS, type EventKind } from '../data/events';
import type { GameMap } from './GameMap';

/**
 * Seed of the stream that decides which event each event room of a floor
 * holds. Separate from the map, enemy, loot and run streams.
 */
export function eventSeed(seed: string, floor: number): string {
  return `${seed}:event:${floor}`;
}

/**
 * One unresolved event per event room, rooms in ascending id order. The kinds
 * are dealt from a shuffled deck of all six, reshuffled when it runs out, so a
 * floor repeats a kind only when it has more event rooms than kinds.
 * Uses its own seed stream and never touches the run's `rngState`.
 */
export function placeEvents(seed: string, floor: number, map: GameMap): FloorEvent[] {
  const rng = new RandomGenerator(eventSeed(seed, floor));
  const rooms = map.rooms.filter((room) => room.type === 'event').sort((a, b) => a.id - b.id);
  const events: FloorEvent[] = [];
  let deck: EventKind[] = [];
  for (const room of rooms) {
    if (deck.length === 0) deck = rng.shuffle(EVENT_KINDS);
    events.push({ roomId: room.id, kind: deck.shift() as EventKind, resolved: false });
  }
  return events;
}
