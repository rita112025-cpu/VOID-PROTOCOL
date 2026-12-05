import { describe, expect, it } from 'vitest';
import { validateGameState } from '../src/systems/SaveSchema';
import { BOT_KINDS } from './sim/bots';
import { runBot } from './sim/simulate';

/**
 * Small smoke run of the balance bots for the default `npm test` (the full
 * 200-seed run is `npm run balance`). Checks that the bots and the engine play
 * whole floors without errors, that every state on the way can be saved, and a
 * loose floor under the results; the real target ranges live in the full run.
 */
const SEEDS = Array.from({ length: 10 }, (_, i) => String(i + 1));

describe('balance bots, smoke run (10 seeds)', () => {
  it.each(BOT_KINDS)('%s plays every seed to an end, and every state on the way is savable', (bot) => {
    for (const seed of SEEDS) {
      const result = runBot(seed, bot, {
        onStep: (state) => {
          const problem = validateGameState(JSON.parse(JSON.stringify(state)));
          if (problem) throw new Error(`${bot} seed ${seed} turn ${state.turn}: ${problem}`);
        },
      });
      expect(['reached', 'enemy', 'suffocation'], `${bot} seed ${seed}: ${result.outcome}`).toContain(result.outcome);
    }
  });

  it('is repeatable: the same seed gives the same run', () => {
    for (const bot of BOT_KINDS) expect(runBot('7', bot).final).toEqual(runBot('7', bot).final);
  });

  it('a loose floor: the Looter reaches the exit room in at least half of the seeds', () => {
    const reached = SEEDS.filter((seed) => runBot(seed, 'looter').outcome === 'reached').length;
    expect(reached).toBeGreaterThanOrEqual(SEEDS.length / 2);
  });
});
