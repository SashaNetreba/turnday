import { execFile } from 'node:child_process';
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { externalResources, nonTextFiles, removeAnalytics } from './report-html.ts';
import { keepTextAttachments, missingSuites, repeatedTests, type RawResult } from './results.ts';

export interface BuildOptions {
  readonly resultsDir: string;
  readonly outDir: string;
  /** Throws if the folder holds a secret or guest data. */
  readonly scan: (dir: string) => void;
}

const allureCli = fileURLToPath(new URL('../node_modules/allure/cli.js', import.meta.url));
const allureConfig = fileURLToPath(new URL('../allurerc.json', import.meta.url));

const readJson = (path: string): unknown => JSON.parse(readFileSync(path, 'utf8'));

/** Fails unless the folder holds exactly one run of every expected suite. */
function checkResults(resultsDir: string): void {
  const names = existsSync(resultsDir) ? readdirSync(resultsDir) : [];
  const results = names
    .filter((name) => name.endsWith('-result.json'))
    .map((name) => readJson(join(resultsDir, name)) as RawResult);
  const missing = missingSuites(results);
  if (missing.length > 0) {
    throw new Error(
      `No results in ${resultsDir} for: ${missing.join(', ')}. ` +
        'Run these tests first; `pnpm report:local` runs them and builds the report.',
    );
  }
  const repeated = repeatedTests(results);
  if (repeated > 0) {
    throw new Error(
      `${resultsDir} holds results from more than one run (${String(repeated)} tests have several results). ` +
        'Use `pnpm report:local`: it deletes the old results, runs the tests and builds the report.',
    );
  }
}

/** Raw results for the public report: only results, fixtures and global errors, with their text attachments. */
function copyPublicResults(from: string, to: string): void {
  mkdirSync(to);
  for (const name of readdirSync(from)) {
    if (!/-(?:result|container|globals)\.json$/.test(name)) continue;
    const { json, sources } = keepTextAttachments(readJson(join(from, name)));
    writeFileSync(join(to, name), JSON.stringify(json));
    for (const source of sources) {
      if (existsSync(join(from, source))) copyFileSync(join(from, source), join(to, source));
    }
  }
}

/**
 * Runs the Allure CLI, takes the analytics out of its page, writes the page to `outDir` and returns it. Allure's other files
 * stay in `cwd`: the page works without them, and the checks don't read them.
 */
async function generate(
  resultsDir: string,
  outDir: string,
  reportName: string,
  cwd: string,
): Promise<string> {
  const raw = mkdtempSync(join(cwd, 'allure-'));
  const args = ['generate', resultsDir, '--config', allureConfig, '--output', raw];
  // cwd is a temporary folder: Allure writes nothing into the repo and reads no git details from it.
  // execFile rejects, with Allure's output in the message, if the CLI doesn't exit with 0.
  await promisify(execFile)(process.execPath, [allureCli, ...args, '--report-name', reportName], {
    cwd,
  });
  const html = removeAnalytics(readFileSync(join(raw, 'index.html'), 'utf8'));
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, 'index.html'), html);
  const external = externalResources(html);
  if (external.length > 0) {
    throw new Error(`The ${reportName} loads from another server: ${external.join(', ')}`);
  }
  return html;
}

/**
 * Builds two reports (ADR 0009): `outDir/full/index.html` with all attachments, and `outDir/public/index.html` with text
 * attachments only. They reach `outDir` after every check has passed; if one fails, `outDir` doesn't exist.
 */
export async function buildReports({ resultsDir, outDir, scan }: BuildOptions): Promise<void> {
  rmSync(outDir, { recursive: true, force: true });
  checkResults(resultsDir);
  scan(resultsDir);

  const work = mkdtempSync(join(tmpdir(), 'allure-report-'));
  try {
    const publicResults = join(work, 'public-results');
    const built = join(work, 'built');
    copyPublicResults(resultsDir, publicResults);
    const builds = [
      generate(publicResults, join(built, 'public'), 'Turnday public report', work),
      generate(resultsDir, join(built, 'full'), 'Turnday full report', work),
    ] as const;
    // If one fails, the other must have stopped writing before `work` is deleted.
    await Promise.allSettled(builds);
    const [publicPage] = await Promise.all(builds);
    const nonText = nonTextFiles(publicPage);
    if (nonText.length > 0) {
      throw new Error(`The public report holds files that are not text: ${nonText.join(', ')}`);
    }
    scan(built);
    cpSync(built, outDir, { recursive: true });
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}
