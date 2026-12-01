import { defineConfig } from 'vitest/config';

export default defineConfig({
  // NestJS uses TypeScript's legacy decorators (tsconfig experimentalDecorators); Vite's oxc transform needs them
  // switched on explicitly, or a decorated class reaches Node untransformed.
  oxc: { decorator: { legacy: true, emitDecoratorMetadata: true } },
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts'],
    // Allure results for the CI report (ADR 0006); the report itself is built by `pnpm report`.
    reporters: ['default', ['allure-vitest/reporter', { resultsDir: '../../allure-results' }]],
  },
});
