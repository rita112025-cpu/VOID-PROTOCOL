import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    // Two whole-run tests in EnemyMovement.test.ts take about 3 seconds each when run alone, close to
    // vitest's 5 second default; under the parallel load of the full suite one of them timed out once.
    // Only the time limit is relaxed: no assertion changed.
    testTimeout: 20000,
  },
});
