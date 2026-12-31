import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts'],
    // Allure results only for the report (`pnpm test:allure`), as in packages/domain.
    ...(process.env.ALLURE_RESULTS === '1' && {
      reporters: [
        'default',
        ['allure-vitest/reporter', { resultsDir: '../../allure-results', reportMatchers: false }],
      ],
    }),
  },
});
