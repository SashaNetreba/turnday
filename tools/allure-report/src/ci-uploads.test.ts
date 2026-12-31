// CI artifacts of a public repo are public, so CI uploads test output only after gitleaks has scanned it (ADR 0009).
// Reads the workflows as text: a form it doesn't know, such as several paths in one upload, counts as not scanned.
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

/** The jobs of a workflow as text, without full-line comments. */
function jobsOf(workflow: string): string[] {
  const code = workflow.replace(/^ *#.*\n/gm, '');
  return code
    .slice(code.indexOf('\njobs:\n'))
    .split(/^ {2}(?=[\w-]+:$)/m)
    .slice(1);
}

/** The uploads, as "job: path", that don't wait for a scan of that folder earlier in the same job. */
function unscannedUploads(workflow: string): string[] {
  return jobsOf(workflow).flatMap((job) => {
    const [head = '', ...steps] = job.split(/^ {6}- /m);
    return steps.flatMap((step, index) => {
      if (!/^ *uses: actions\/upload-/m.test(step)) return [];
      const path = /^ *path: ([\w./-]+?)\/?$/m.exec(step)?.[1] ?? '(unknown path)';
      const before = steps.slice(0, index);
      const condition = /^ *if: (.+)$/m.exec(step)?.[1];
      const scanned =
        condition?.includes("&& steps.scan.outcome == 'success'") === true &&
        before.some(
          (s) =>
            /^ *id: scan$/m.test(s) &&
            s.split('\n').some((line) => line.endsWith(`tools/gitleaks/scan.sh output ${path}`)),
        );
      // `pnpm report` scans by itself, and leaves no allure-report/ if it finds something.
      // A condition with always(), failure() or cancelled() could upload although `pnpm report` failed.
      const built =
        !/(?:always|failure|cancelled)\(/.test(condition ?? '') &&
        path.startsWith('allure-report/') &&
        before.some((s) => /^ *run: pnpm report$/m.test(s));
      return scanned || built ? [] : [`${head.split(':')[0] ?? ''}: ${path}`];
    });
  });
}

const workflows = fileURLToPath(new URL('../../../.github/workflows/', import.meta.url));

describe('uploads in the CI workflows', () => {
  it.each(readdirSync(workflows))('%s uploads nothing that was not scanned first', (file) => {
    expect(unscannedUploads(readFileSync(workflows + file, 'utf8'))).toEqual([]);
  });

  it('ci.yml has uploads, so the test above checks something', () => {
    expect(readFileSync(`${workflows}ci.yml`, 'utf8')).toContain('uses: actions/upload-artifact@');
  });
});

describe('GitHub Pages in ci.yml', () => {
  const ci = readFileSync(`${workflows}ci.yml`, 'utf8');
  const onlyMain = "github.event_name == 'push' && github.ref == 'refs/heads/main'";

  it('gets only the public report, and only from a push to main', () => {
    const uploads = jobsOf(ci)
      .flatMap((job) => job.split(/^ {6}- /m))
      .filter((step) => step.includes('uses: actions/upload-pages-artifact@'));
    expect(uploads).toHaveLength(1);
    expect(uploads[0]).toMatch(/^ *path: allure-report\/public\/$/m);
    expect(uploads[0]).toContain(`if: ${onlyMain}\n`);
  });

  it('is deployed by one job, only for main, and that job alone may write', () => {
    const [pages = '', ...more] = jobsOf(ci).filter((job) => job.includes('actions/deploy-pages@'));
    expect(more).toEqual([]);
    expect(pages).toContain(`&& ${onlyMain} }}\n`);
    expect(pages).toContain('    permissions:\n      pages: write\n      id-token: write\n    ');
    expect(ci.match(/: ?write\b/g)).toHaveLength(2);
    expect(ci).toContain('\npermissions:\n  contents: read\n\n');
  });
});

describe('unscannedUploads', () => {
  const scan = `      - id: scan
        run: bash tools/gitleaks/scan.sh output results
`;
  const upload = (
    condition: string,
    path = 'results/',
  ): string => `      - uses: actions/upload-artifact@v7
${condition}        with:
          path: ${path}
`;
  const afterScan = "        if: ${{ !cancelled() && steps.scan.outcome == 'success' }}\n";
  const job = (...steps: string[]): string =>
    `on: push\njobs:\n  api:\n    steps:\n${steps.join('')}`;

  it('accepts an upload that waits for the scan of its folder', () => {
    expect(unscannedUploads(job(scan, upload(afterScan)))).toEqual([]);
  });

  it.each([
    ['there is no scan', job(upload(afterScan))],
    ['the scan comes later', job(upload(afterScan), scan)],
    ['it runs whatever the scan says', job(scan, upload('        if: always()\n'))],
    ['the scan is only in a comment', job('      # id: scan\n', upload(afterScan))],
    ['the scan is in another job', `${job(scan)}  web:\n    steps:\n${upload(afterScan)}`],
  ])('names the upload when %s', (_, workflow) => {
    expect(unscannedUploads(workflow)).toEqual([expect.stringMatching(/^(?:api|web): results$/)]);
  });

  it('names the upload when another folder was scanned, or when it has several paths', () => {
    expect(unscannedUploads(job(scan, upload(afterScan, 'traces/')))).toEqual(['api: traces']);
    expect(unscannedUploads(job(scan, upload(afterScan, '|\n            results/')))).toEqual([
      'api: (unknown path)',
    ]);
  });

  it('accepts a built report only after a successful `pnpm report`', () => {
    const report = '      - run: pnpm report\n';
    const page = 'allure-report/full/';
    expect(unscannedUploads(job(report, upload('', page)))).toEqual([]);
    // Without always(), failure() or cancelled(), GitHub adds success() to a condition.
    const main = "        if: github.ref == 'refs/heads/main'\n";
    expect(unscannedUploads(job(report, upload(main, page)))).toEqual([]);
    expect(unscannedUploads(job(upload('', page)))).toEqual(['api: allure-report/full']);
    expect(unscannedUploads(job(report, upload('        if: always()\n', page)))).toEqual([
      'api: allure-report/full',
    ]);
  });
});
