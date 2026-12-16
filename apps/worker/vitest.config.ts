import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // The same throwaway Postgres as packages/db (docs/decisions/0019).
    globalSetup: ['../../packages/db/test/global-setup.ts'],
    hookTimeout: 120_000,
    testTimeout: 30_000,
  },
});
