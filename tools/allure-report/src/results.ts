/** The parts of a raw Allure result (`*-result.json`) that this tool reads. */
export interface RawResult {
  readonly fullName?: string;
  /** The same for every run of a test. */
  readonly historyId?: string;
  readonly labels?: readonly { readonly name: string; readonly value: string }[];
}

/** Without this list, a CI job that wrote no results would leave a report that looks complete. */
const EXPECTED_SUITES: readonly {
  readonly name: string;
  readonly has: (r: RawResult) => boolean;
}[] = [
  {
    name: 'Domain (@turnday/domain)',
    has: (r) => r.fullName?.startsWith('@turnday/domain:') === true,
  },
  {
    name: 'Importer (@turnday/rezlynx-csv)',
    has: (r) => r.fullName?.startsWith('@turnday/rezlynx-csv:') === true,
  },
  {
    name: 'API (@turnday/api)',
    has: (r) => r.fullName?.startsWith('@turnday/api:') === true,
  },
  {
    name: 'E2E (Playwright)',
    has: (r) => r.labels?.some((l) => l.name === 'framework' && l.value === 'playwright') === true,
  },
];

/** The expected suites that have no result. */
export function missingSuites(results: readonly RawResult[]): string[] {
  return EXPECTED_SUITES.filter((suite) => !results.some(suite.has)).map((suite) => suite.name);
}

/**
 * How many tests have more than one result. In one run no test has (Playwright runs with `retries: 0`), so more than 0
 * means that the folder holds several runs.
 */
export function repeatedTests(results: readonly RawResult[]): number {
  const ids = results.flatMap((r) => r.historyId ?? []);
  return new Set(ids.filter((id, index) => ids.indexOf(id) !== index)).size;
}

/** The only attachments that reach the public report. HTML and SVG are left out: they can hold pictures. */
const TEXT_TYPES: readonly unknown[] = [
  'text/plain',
  'text/markdown',
  'text/csv',
  'application/json',
];

/**
 * A copy of raw Allure JSON with only its text attachments, at any depth (steps have attachments of their own), and the
 * names of the files these point to. An attachment that names a path instead of a file in the results folder is removed.
 */
export function keepTextAttachments(json: unknown): { json: unknown; sources: string[] } {
  const sources: string[] = [];
  const isText = (attachment: unknown): boolean => {
    if (typeof attachment !== 'object' || attachment === null) return false;
    const { type, source } = attachment as { type?: unknown; source?: unknown };
    if (!TEXT_TYPES.includes(type) || typeof source !== 'string' || /[/\\]/.test(source)) {
      return false;
    }
    sources.push(source);
    return true;
  };
  const copy = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(copy);
    if (typeof value !== 'object' || value === null) return value;
    return Object.fromEntries(
      Object.entries(value).map(([key, child]: [string, unknown]) => [
        key,
        key === 'attachments' && Array.isArray(child) ? child.filter(isText) : copy(child),
      ]),
    );
  };
  return { json: copy(json), sources };
}
