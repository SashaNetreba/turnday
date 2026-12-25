import { parse } from 'csv-parse/sync';

/** The only files that may hold a guest list. Must equal the allowlist path in .gitleaks.toml (tested). */
export const FIXTURE_PATH = '^tests/fixtures/[^/]+\\.sample\\.csv$';

export const isFixture = (path: string): boolean => new RegExp(FIXTURE_PATH).test(path);

const COLUMNS = [
  ...['BookRef', 'GuestName', 'FolioID', 'Arrival', 'Departure', 'RoomID', 'RoomType', 'Package'],
  ...['FirstNightRate', 'TotalCost', 'VIP', 'GroupedBKLines', 'RoomMoves', 'Adults', 'Children'],
  ...['Infants', 'MarketSegment', 'MediaSource', 'GDSRef', 'CRSRef1', 'Channel'],
];

/** A fixed list, not a pattern: a new invented guest is added here on purpose. */
const INVENTED_GUESTS = [
  'Guest 1',
  'Guest 2',
  'Guest 3',
  'Guest 4',
  'Guest 5',
  'Guest 6',
  'Guest 7',
];

/** The private columns (CLAUDE.md) and the booking refs: only values that no real export contains. */
const ANONYMISED: Readonly<Record<string, (value: string) => boolean>> = {
  GuestName: (value) => INVENTED_GUESTS.includes(value),
  BookRef: (value) => /^(TEST|BUSY)\d{4}\/\d+$/.test(value),
  FirstNightRate: (value) => value === '0.000',
  TotalCost: (value) => value === '0.000',
  GDSRef: (value) => /^GDS\d{5}$/.test(value),
  CRSRef1: (value) => /^CRS\d{5}$/.test(value),
};

/** Problems in one fixture. Never contains a value from the file: the output ends up in public CI logs. */
export function fixtureProblems(path: string, text: string): string[] {
  const lineOfRow: number[] = [];
  let rows: string[][];
  try {
    rows = parse(text, {
      bom: true,
      relax_column_count: true,
      on_record: (values: string[], { lines }) => {
        lineOfRow.push(lines);
        return values;
      },
    });
  } catch {
    // The parser's message may quote the file, so it is dropped.
    return [`${path}: malformed CSV`];
  }

  if (rows[0]?.join() !== COLUMNS.join()) {
    return [`${path} line 1: not the RezLynx Guest List header`];
  }

  return rows.slice(1).flatMap((values, index) => {
    const at = `${path} line ${String(lineOfRow[index + 1])}`;
    const notAnonymised = COLUMNS.filter(
      (column, position) => ANONYMISED[column]?.(values[position] ?? '') === false,
    ).map((column) => `${at}: ${column} is not an anonymised value`);
    // RezLynx ends every row with a comma: one empty value after the last column.
    const extra = values.slice(COLUMNS.length).some((value) => value !== '');
    return extra
      ? [...notAnonymised, `${at}: unexpected value after the last column`]
      : notAnonymised;
  });
}

/**
 * Document and spreadsheet files that may not be committed: gitleaks can't read most of them.
 * A Numbers file can be a folder, which git lists as the files inside it (guests.numbers/Index.zip).
 */
export function forbiddenFiles(paths: readonly string[]): string[] {
  return paths.filter(
    (path) => /\.((xlsx?|ods|docx?|pdf|csv|tsv)$|numbers(\/|$))/i.test(path) && !isFixture(path),
  );
}
