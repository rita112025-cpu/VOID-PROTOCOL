import { defineConfig } from 'vitest/config';

/**
 * Only for `npm run balance` (docs/PHASE3_PLAN.md section 8.2): the full
 * balance simulation, kept out of the default `npm test`.
 */
export default defineConfig({
  test: {
    include: ['tests/sim/**/*.balance.ts'],
    environment: 'node',
    testTimeout: 300000,
  },
});
