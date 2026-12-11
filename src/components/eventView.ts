import type { GameAction } from '../core/GameEngine';
import type { GameState } from '../core/GameState';
import { EVENT_DEFS, EVENT_OPTIONS, type EventKind, type EventOption } from '../data/events';
import { refusalOf } from './trial';

export interface EventOptionRow {
  option: EventOption;
  label: string;
  description: string;
  /** Why the engine would refuse this option right now, or null when it can be chosen. */
  blockedReason: string | null;
}

/** The options of the pending event, in order, each with the engine's own reason when it cannot be chosen. */
export function eventOptions(state: GameState): EventOptionRow[] {
  const pending = state.pendingEvent;
  if (pending === null) return [];
  const def = EVENT_DEFS[pending.kind];
  return EVENT_OPTIONS.map((option) => {
    const action: GameAction = { type: 'chooseEvent', option };
    return {
      option,
      label: def.options[option].label,
      description: def.options[option].description,
      blockedReason: refusalOf(state, action),
    };
  });
}

/** The title of an event, straight from the event table. */
export function eventTitle(kind: EventKind): string {
  return EVENT_DEFS[kind].title;
}
