// Usage: node tools/allure-report/src/clean.ts  (Node >= 22.18), the first step of `pnpm report:local`
// Deletes allure-results/: every test run adds files and none removes them, so a report would mix old runs with new ones.
import { rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

rmSync(fileURLToPath(new URL('../../../allure-results', import.meta.url)), {
  recursive: true,
  force: true,
});
