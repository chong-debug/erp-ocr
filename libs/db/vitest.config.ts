import { defineConfig } from 'vitest/config';

// The migrations' tests, each beside its migration (src/*/migrations/), against Mongo (scripts/test.sh).
export default defineConfig({
  test: {
    include: ['test/**/*.test.ts', 'src/**/*.test.ts'],
    testTimeout: 20_000,
    hookTimeout: 30_000,
  },
});
