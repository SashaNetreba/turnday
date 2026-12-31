import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts'],
    // Allure results only for the report (`pnpm test:allure`), so hooks and mutant runs write none. reportMatchers: false,
    // or each of the thousands of expect() calls in the property tests becomes a step.
    ...(process.env.ALLURE_RESULTS === '1' && {
      reporters: [
        'default',
        ['allure-vitest/reporter', { resultsDir: '../../allure-results', reportMatchers: false }],
      ],
    }),
    coverage: {
      provider: 'v8',
      // Tests and fixtures live in test/ (ADR 0005), so src/ is product code only. Stryker (ADR 0002) mutates src/ too.
      include: ['src/**/*.ts'],
    },
  },
});
