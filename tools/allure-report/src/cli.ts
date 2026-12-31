// Usage: node tools/allure-report/src/cli.ts [results folder] [output folder]  (Node >= 22.18)
// Builds the full and the public Allure report (ADR 0009). Exit 1 if a check fails; then there is no output folder.
import { spawnSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildReports } from './build.ts';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const resultsDir = resolve(process.argv[2] ?? join(root, 'allure-results'));
const outDir = resolve(process.argv[3] ?? join(root, 'allure-report'));

function scan(dir: string): void {
  const script = join(root, 'tools', 'gitleaks', 'scan.sh');
  const { status } = spawnSync('bash', [script, 'output', dir], { stdio: 'inherit' });
  if (status !== 0) throw new Error(`gitleaks found something in ${dir}, or could not scan it.`);
}

try {
  await buildReports({ resultsDir, outDir, scan });
  console.log(`full report:   ${join(outDir, 'full', 'index.html')}`);
  console.log(`public report: ${join(outDir, 'public', 'index.html')}`);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
