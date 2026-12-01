import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      // Tests and fixtures live in test/ (ADR 0005), so src/ is product code only. Stryker (ADR 0002) mutates src/ too.
      include: ['src/**/*.ts'],
    },
  },
});
