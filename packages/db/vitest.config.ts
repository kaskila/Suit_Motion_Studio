import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globalSetup: ['./test/global-setup.ts'],
    // Starting Postgres takes a few seconds the first time.
    hookTimeout: 120_000,
    testTimeout: 30_000,
  },
});
