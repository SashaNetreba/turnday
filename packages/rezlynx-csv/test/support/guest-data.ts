import { parse } from 'csv-parse/sync';

/** The only files that may hold a guest list. Must equal the allowlist path in .gitleaks.toml (tested). */
export const FIXTURE_PATH = '^tests/fixtures/[^/]+\\.sample\\.csv$';

export const isFixture = (path: string): boolean => new RegExp(FIXTURE_PATH).test(path);

const UP_TO_INFANTS = [
  ...['BookRef', 'GuestName', 'FolioID', 'Arrival', 'Departure', 'RoomID', 'RoomType', 'Package'],
  ...['FirstNightRate', 'TotalCost', 'VIP', 'GroupedBKLines', 'RoomMoves', 'Adults', 'Children'],
  'Infants',
];
const AFTER_INFANTS = ['MarketSegment', 'MediaSource', 'GDSRef', 'CRSRef1', 'Channel'];

/**
 * The two headers seen in real exports (docs/domain-model.md §8). A fixture must have exactly one of them: in any
 * other header a personal column could go unnoticed.
 */
const HEADERS: readonly (readonly string[])[] = [
  [...UP_TO_INFANTS, ...AFTER_INFANTS],
  [...UP_TO_INFANTS, 'CreatedDate', 'CreatedBy', ...AFTER_INFANTS],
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

/** CreatedBy holds staff logins. A fixed list, like the guests. */
const INVENTED_LOGINS = ['STAFF1', 'STAFF2'];

/**
 * The private columns (CLAUDE.md) and the booking refs: only invented values, a zero rate, or the empty GDS/CRS ref of
 * a direct booking.
 */
const ANONYMISED: Readonly<Record<string, (value: string) => boolean>> = {
  GuestName: (value) => INVENTED_GUESTS.includes(value),
  CreatedBy: (value) => INVENTED_LOGINS.includes(value),
  BookRef: (value) => /^(TEST|BUSY)\d{4}\/\d+$/.test(value),
  FirstNightRate: (value) => /^0\.000?$/.test(value),
  TotalCost: (value) => /^0\.000?$/.test(value),
  GDSRef: (value) => /^(GDS\d{5})?$/.test(value),
  CRSRef1: (value) => /^(CRS\d{5})?$/.test(value),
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

  const columns = HEADERS.find((header) => header.join() === rows[0]?.join());
  if (columns === undefined) {
    return [`${path} line 1: not the RezLynx Guest List header`];
  }

  return rows.slice(1).flatMap((values, index) => {
    const at = `${path} line ${String(lineOfRow[index + 1])}`;
    const notAnonymised = columns
      .filter((column, position) => ANONYMISED[column]?.(values[position] ?? '') === false)
      .map((column) => `${at}: ${column} is not an anonymised value`);
    // RezLynx ends every row with a comma: one empty value after the last column.
    const extra = values.slice(columns.length).some((value) => value !== '');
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
