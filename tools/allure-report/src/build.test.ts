// Builds real reports with the installed Allure CLI from made-up results, so an Allure update that changes its page fails here.
import { spawn, spawnSync } from 'node:child_process';
import {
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

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { buildReports } from './build.ts';
import { externalResources, nonTextFiles } from './report-html.ts';

const work = mkdtempSync(join(tmpdir(), 'allure-report-test-'));
afterAll(() => {
  rmSync(work, { recursive: true, force: true });
});

const png = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
const noScan = (): void => undefined;

interface Attachment {
  name: string;
  type: string;
  source: string;
  content: string | Buffer;
}
const text: Attachment = {
  name: 'error-context',
  type: 'text/markdown',
  source: 'a-attachment.md',
  content: 'cottage 5',
};
const screenshot: Attachment = {
  name: 'screenshot',
  type: 'image/png',
  source: 'b-attachment.png',
  content: png,
};

let cases = 0;
/** Raw results of one passed API test and one failed E2E test, in new folders. */
function sample(
  attachments: Attachment[],
  message = 'expected 5',
): { results: string; out: string } {
  cases += 1;
  const results = join(work, `results-${String(cases)}`);
  mkdirSync(results);
  const base = { stage: 'finished', steps: [], parameters: [], links: [], start: 1, stop: 2 };
  const write = (name: string, result: object): void => {
    writeFileSync(join(results, `${name}-result.json`), JSON.stringify({ ...base, ...result }));
  };
  write('api', {
    uuid: 'api',
    historyId: 'api',
    name: 'an API test',
    fullName: '@turnday/api:test/a.api.test.ts#a',
    status: 'passed',
    attachments: [],
    labels: [{ name: 'host', value: 'someones-laptop.local' }],
  });
  write('e2e', {
    uuid: 'e2e',
    historyId: 'e2e',
    name: 'an E2E test',
    fullName: 'schedule.e2e.ts › a',
    status: 'failed',
    statusDetails: { message },
    attachments: attachments.map(({ name, type, source }) => ({ name, type, source })),
    labels: [{ name: 'framework', value: 'playwright' }],
  });
  for (const { source, content } of attachments) writeFileSync(join(results, source), content);
  return { results, out: join(work, `out-${String(cases)}`) };
}

describe('buildReports', () => {
  const scanned: string[] = [];
  let full = '';
  let publicPage = '';
  let outFiles: string[] = [];

  beforeAll(async () => {
    const { results, out } = sample([text, screenshot]);
    await buildReports({ resultsDir: results, outDir: out, scan: (dir) => scanned.push(dir) });
    full = readFileSync(join(out, 'full', 'index.html'), 'utf8');
    publicPage = readFileSync(join(out, 'public', 'index.html'), 'utf8');
    scanned[0] = scanned[0] === results ? 'raw results' : 'something else';
    outFiles = readdirSync(out, { recursive: true, encoding: 'utf8' }).sort();
  });

  it('writes one page per report and nothing else, because the checks read only the page', () => {
    expect(outFiles).toEqual([
      'full',
      join('full', 'index.html'),
      'public',
      join('public', 'index.html'),
    ]);
  });

  it('builds both reports although a test failed', () => {
    expect(full).toContain('<title>');
    expect(publicPage).toContain('<title>');
  });

  it('loads nothing from another server in either report', () => {
    expect(externalResources(full)).toEqual([]);
    expect(externalResources(publicPage)).toEqual([]);
  });

  it('keeps the screenshot in the full report and leaves it out of the public one', () => {
    expect(nonTextFiles(full)).toHaveLength(1);
    expect(nonTextFiles(publicPage)).toEqual([]);
  });

  it('keeps the text attachment in the public report', () => {
    expect(publicPage).toContain(Buffer.from(text.content).toString('base64'));
  });

  it('scans the raw results first, then the built reports', () => {
    expect(scanned).toHaveLength(2);
    expect(scanned[0]).toBe('raw results');
  });

  it('shows no computer name', () => {
    const decoded = [...publicPage.matchAll(/"([A-Za-z0-9+/=]{40,})"/g)]
      .map(([, data]) => Buffer.from(data ?? '', 'base64').toString('utf8'))
      .join('\n');
    expect(decoded).toContain('an API test');
    expect(decoded).not.toContain('someones-laptop');
  });
});

// Each case below has its own folders and starts Allure, so they run side by side.
describe.concurrent('buildReports leaves no report behind when it fails', () => {
  it('a suite has no results', async () => {
    const { results, out } = sample([]);
    rmSync(join(results, 'e2e-result.json'));
    await expect(buildReports({ resultsDir: results, outDir: out, scan: noScan })).rejects.toThrow(
      /E2E \(Playwright\)/,
    );
    expect(existsSync(out)).toBe(false);
  });

  it('the results folder is missing', async () => {
    const out = join(work, 'out-missing');
    await expect(
      buildReports({ resultsDir: join(work, 'missing'), outDir: out, scan: noScan }),
    ).rejects.toThrow(/pnpm report:local/);
    expect(existsSync(out)).toBe(false);
  });

  it('the results come from more than one run; it stops before the slow scan', async () => {
    const { results, out } = sample([]);
    const older = readFileSync(join(results, 'api-result.json'), 'utf8');
    writeFileSync(
      join(results, 'older-result.json'),
      older.replace('"uuid":"api"', '"uuid":"old"'),
    );
    let scans = 0;
    const scan = (): void => {
      scans += 1;
    };
    await expect(buildReports({ resultsDir: results, outDir: out, scan })).rejects.toThrow(
      /more than one run.*pnpm report:local/,
    );
    expect(scans).toBe(0);
    expect(existsSync(out)).toBe(false);
  });

  it('a picture is attached as text, so it reaches the public page', async () => {
    const { results, out } = sample([{ ...text, content: png }]);
    await expect(buildReports({ resultsDir: results, outDir: out, scan: noScan })).rejects.toThrow(
      /public report holds files that are not text: data\/attachments\//,
    );
    expect(existsSync(out)).toBe(false);
  });

  it.each([1, 2])('scan %i finds something; an older report is removed too', async (failing) => {
    const { results, out } = sample([]);
    mkdirSync(join(out, 'public'), { recursive: true });
    writeFileSync(join(out, 'public', 'index.html'), 'old');
    let scans = 0;
    const scan = (): void => {
      scans += 1;
      if (scans === failing) throw new Error('planted');
    };
    await expect(buildReports({ resultsDir: results, outDir: out, scan })).rejects.toThrow(
      'planted',
    );
    expect(existsSync(out)).toBe(false);
  });
});

// TURN-13, temporary: the CI job `verify` has no gitleaks yet, so there this block is skipped. The branch's CI commit
// installs the pinned gitleaks in that job and removes the skip. Until then the job `gitleaks` tests the scan itself
// (tools/gitleaks/self-test.sh). On a developer's machine gitleaks is required, so here a missing one fails.
const gitleaksMissing = spawnSync('gitleaks', ['version']).status !== 0;
describe
  .skipIf(process.env.CI !== undefined && gitleaksMissing)
  .concurrent('pnpm report with the real gitleaks and a planted fake secret', () => {
    // Built at run time: the whole token in this file would stop the commit.
    const secret = ['ghp', '_k3Vq9TzR1mXw7LbN5cYd', '2HsJ8fGpA4uE6oQi'].join('');
    const cli = fileURLToPath(new URL('./cli.ts', import.meta.url));
    const run = ({ results, out }: { results: string; out: string }) =>
      new Promise<{ status: number | null; output: string; built: boolean }>((resolve, reject) => {
        const child = spawn(process.execPath, [cli, results, out]);
        let output = '';
        const add = (chunk: Buffer): void => {
          output += chunk.toString('utf8');
        };
        child.stdout.on('data', add);
        child.stderr.on('data', add);
        child.on('error', reject);
        child.on('close', (status) => {
          resolve({ status, output, built: existsSync(out) });
        });
      });

    it('control: builds the reports without a secret', async () => {
      expect(await run(sample([text]))).toMatchObject({ status: 0, built: true });
    });

    it('fails on a secret in an error message, without printing it', async () => {
      const result = await run(sample([], `token ${secret}`));
      expect(result).toMatchObject({ status: 1, built: false });
      expect(result.output).toContain('github-pat');
      expect(result.output).not.toContain(secret);
    });

    it('fails on a secret inside a trace (zip)', async () => {
      const file = join(work, 'trace.network');
      const zip = join(work, 'trace.zip');
      writeFileSync(file, `authorization: ${secret}`);
      expect(spawnSync('zip', ['-q', '-j', zip, file]).status).toBe(0);
      const trace = {
        name: 'trace',
        type: 'application/vnd.allure.playwright-trace',
        source: 't-attachment.zip',
        content: readFileSync(zip),
      };
      const result = await run(sample([trace]));
      expect(result).toMatchObject({ status: 1, built: false });
      expect(result.output).toContain('github-pat');
    });
  });
