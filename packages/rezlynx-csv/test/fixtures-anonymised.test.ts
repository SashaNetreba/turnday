// Privacy (CLAUDE.md): only anonymised guest lists may be committed. gitleaks (.gitleaks.toml) blocks the RezLynx
// format everywhere except tests/fixtures/*.sample.csv, and can't read documents and spreadsheets. This test covers both.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { FIXTURE_PATH, fixtureProblems, forbiddenFiles, isFixture } from './support/guest-data.js';

const root = fileURLToPath(new URL('../../..', import.meta.url));

/** Reads the git index, not the working tree: the staged version is what gets committed. */
const git = (...args: string[]): string =>
  execFileSync('git', args, { cwd: root, encoding: 'utf8' });
const committedPaths = git('ls-files', '-z')
  .split('\0')
  .filter((path) => path !== '');

const COLUMNS =
  'BookRef,GuestName,FolioID,Arrival,Departure,RoomID,RoomType,Package,FirstNightRate,TotalCost,VIP,GroupedBKLines,' +
  'RoomMoves,Adults,Children,Infants,MarketSegment,MediaSource,GDSRef,CRSRef1,Channel';

/** The longer export (docs/domain-model.md §8): 23 columns, two of them after Infants. */
const COLUMNS_23 = COLUMNS.replace('Infants,', 'Infants,CreatedDate,CreatedBy,');

const ANONYMISED: Readonly<Record<string, string>> = {
  BookRef: 'TEST0001/1',
  GuestName: 'Guest 1',
  CreatedBy: 'STAFF1',
  FirstNightRate: '0.000',
  TotalCost: '0.000',
  GDSRef: 'GDS00001',
  CRSRef1: 'CRS00001',
};

/** A row as RezLynx writes it: every value quoted, a trailing comma. */
const row = (changes: Readonly<Record<string, string>> = {}, columns = COLUMNS): string =>
  columns
    .split(',')
    .map((column) => `"${changes[column] ?? ANONYMISED[column] ?? '1'}",`)
    .join('');
const csv = (...lines: string[]): string => lines.join('\n') + '\n';
const problems = (...lines: string[]): string[] => fixtureProblems('a.sample.csv', csv(...lines));

describe('committed files hold no real guest data', () => {
  const fixtures = committedPaths.filter(isFixture);

  it('finds the fixtures (otherwise the next test would check nothing)', () => {
    expect(fixtures).toContain('tests/fixtures/rezlynx-guest-list.sample.csv');
  });

  it.each(fixtures)('%s is anonymised', (path) => {
    expect(fixtureProblems(path, git('show', `:${path}`))).toEqual([]);
  });

  it('checks exactly the files that .gitleaks.toml exempts from the guest list rules', () => {
    const config = readFileSync(new URL('../../../.gitleaks.toml', import.meta.url), 'utf8');
    const exempt = config.split('\n').filter((line) => line.startsWith('paths ='));

    expect(exempt).toEqual(Array<string>(2).fill(`paths = ['''${FIXTURE_PATH}''']`));
  });

  it('has no document or spreadsheet outside tests/fixtures/*.sample.csv', () => {
    expect(forbiddenFiles(committedPaths)).toEqual([]);
  });
});

describe('fixtureProblems', () => {
  it('accepts an anonymised guest list, with or without a BOM', () => {
    expect(problems(COLUMNS, row(), row({ BookRef: 'BUSY0002/3', GuestName: 'Guest 7' }))).toEqual(
      [],
    );
    expect(problems(String.fromCharCode(0xfeff) + COLUMNS, row())).toEqual([]);
  });

  it.each([
    ['GuestName', 'Invented Person'],
    ['GuestName', 'Guest 8'],
    ['GuestName', 'Guest 1 Invented'],
    ['GuestName', ''],
    ['BookRef', 'XX000900/1'],
    ['FirstNightRate', '99.000'],
    ['TotalCost', '199.000'],
    ['GDSRef', '1234567890'],
    ['CRSRef1', 'ABC-1234567'],
  ])('reports %s = %j by file, line and column, without the value', (column, value) => {
    expect(problems(COLUMNS, row(), row({ [column]: value }))).toEqual([
      `a.sample.csv line 3: ${column} is not an anonymised value`,
    ]);
  });

  it('accepts an anonymised 23-column export', () => {
    expect(problems(COLUMNS_23, row({}, COLUMNS_23))).toEqual([]);
  });

  it('accepts rates with two decimals and empty GDS/CRS refs, as in direct bookings', () => {
    const direct = { FirstNightRate: '0.00', TotalCost: '0.00', GDSRef: '', CRSRef1: '' };

    expect(problems(COLUMNS, row(direct))).toEqual([]);
  });

  it.each([
    ['CreatedBy', 'invented.login'],
    ['CreatedBy', ''],
    ['GuestName', 'Invented Person'],
    ['GDSRef', '1234567890'], // after the two extra columns: checked by name, not by position
  ])('reports %s = %j in a 23-column export, without the value', (column, value) => {
    expect(problems(COLUMNS_23, row({ [column]: value }, COLUMNS_23))).toEqual([
      `a.sample.csv line 2: ${column} is not an anonymised value`,
    ]);
  });

  it('reports a value beyond the header columns', () => {
    const problem = ['a.sample.csv line 2: unexpected value after the last column'];

    expect(problems(COLUMNS, row() + '"Invented Person"')).toEqual(problem);
    expect(problems(COLUMNS_23, row({}, COLUMNS_23) + '"Invented Person"')).toEqual(problem);
  });

  it('reports a header that is not the Guest List header: its columns could not be checked', () => {
    const problem = ['a.sample.csv line 1: not the RezLynx Guest List header'];

    expect(problems(COLUMNS.replaceAll(',', ';'), row({ GuestName: 'Invented Person' }))).toEqual(
      problem,
    );
    expect(problems(`${COLUMNS},Email`, row())).toEqual(problem);
    expect(problems(row({ GuestName: 'Invented Person' }))).toEqual(problem);
    expect(fixtureProblems('a.sample.csv', '')).toEqual(problem);
  });

  it('reports a malformed file without quoting its content', () => {
    expect(problems(COLUMNS, '"Invented Person')).toEqual(['a.sample.csv: malformed CSV']);
  });
});

describe('forbiddenFiles', () => {
  it.each([
    'xlsx',
    'xls',
    'numbers',
    'numbers/Index.zip', // a Numbers file can be a folder: git then lists only the files inside it
    'ods',
    'docx',
    'doc',
    'pdf',
    'csv',
    'tsv',
    'XLSX',
    'Csv',
  ])('rejects a .%s file, also inside tests/fixtures', (extension) => {
    const paths = [`docs/guests.${extension}`, `tests/fixtures/guests.${extension}`];
    expect(forbiddenFiles(paths)).toEqual(paths);
  });

  it('allows *.sample.csv directly in tests/fixtures only', () => {
    expect(forbiddenFiles(['tests/fixtures/a.sample.csv'])).toEqual([]);

    const elsewhere = [
      'docs/a.sample.csv',
      'tests/fixtures/real/a.sample.csv',
      'x/tests/fixtures/a.sample.csv',
    ];
    expect(forbiddenFiles(elsewhere)).toEqual(elsewhere);
  });

  it('allows images and source files anywhere', () => {
    expect(
      forbiddenFiles(['docs/a.png', 'docs/a.jpg', 'docs/a.svg', 'docs/a.webp', 'src/csv.ts']),
    ).toEqual([]);
  });
});
