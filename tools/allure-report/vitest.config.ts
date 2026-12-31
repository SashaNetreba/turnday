import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
    // build.test.ts runs the real Allure CLI.
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
