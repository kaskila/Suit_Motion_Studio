import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { alias: { '@': resolve(import.meta.dirname, 'src') } },
  test: {
    include: ['test/**/*.test.ts'],
    globalSetup: ['../../packages/db/test/global-setup.ts'],
    hookTimeout: 120_000,
    testTimeout: 30_000,
  },
});
