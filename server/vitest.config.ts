import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    testTimeout: 30000,
    hookTimeout: 30000,
    // Tests share a single Postgres; run files sequentially and use unique data.
    fileParallelism: false,
  },
});
