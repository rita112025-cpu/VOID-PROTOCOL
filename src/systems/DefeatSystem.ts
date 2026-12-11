import { appendLog, type GameState, type LostReason } from '../core/GameState';

const DEFEAT_MESSAGES: Readonly<Record<LostReason, string>> = {
  enemy: '你被擊倒了……',
  suffocation: '你窒息了……',
  event: '你在事件中喪命了……',
};

/**
 * The one way a run is lost, whatever the cause: HP drops to 0, the status
 * becomes 'lost' with its reason, one log line says why. The turn number does
 * not advance, and every later action returns this same state. Never mutates `state`.
 */
export function defeatPlayer(state: GameState, reason: LostReason): GameState {
  const next: GameState = {
    ...state,
    player: { ...state.player, stats: { ...state.player.stats, hp: 0 } },
    status: 'lost',
    lostReason: reason,
  };
  return { ...next, log: appendLog(next, DEFEAT_MESSAGES[reason]) };
}
