import type { Cottage, CottageType } from '@turnday/domain';

/** WARNING: something to act on. NOTE: softer, for information (docs/domain-model.md §8). */
export interface ImportWarning {
  readonly level: 'WARNING' | 'NOTE';
  readonly code:
    | 'UNKNOWN_COTTAGE'
    | 'ROOM_TYPE_MISMATCH'
    | 'UNKNOWN_ROOM_TYPE'
    | 'ROOM_TYPE_NOT_CHECKED'
    | 'UNKNOWN_COLUMNS';
  readonly message: string;
}

/** What the checks need from one row. */
export interface CheckedRow {
  readonly line: number;
  readonly externalRef: string;
  readonly cottageNumber: number;
  readonly roomType: string;
}

/**
 * The exact RoomType values seen in real exports; PREMUIM_3 is RezLynx's own typo (§8). Any other value is unknown and
 * never a mismatch: a new value says nothing about the cottage table.
 */
const ROOM_TYPES: ReadonlyMap<string, CottageType> = new Map([
  ['STABLE', 'STABLE'],
  ['PREMIUM_4', 'PREMIUM'],
  ['PREMUIM_3', 'PREMIUM'],
]);

/** The 23 columns seen in real exports (§8). Only those in parse-guest-list.ts `READ` are read. */
const KNOWN_COLUMNS: readonly string[] = [
  ...['BookRef', 'GuestName', 'FolioID', 'Arrival', 'Departure', 'RoomID', 'RoomType', 'Package'],
  ...['FirstNightRate', 'TotalCost', 'VIP', 'GroupedBKLines', 'RoomMoves', 'Adults', 'Children'],
  ...['Infants', 'CreatedDate', 'CreatedBy', 'MarketSegment', 'MediaSource', 'GDSRef', 'CRSRef1'],
  'Channel',
];

/** What the manager should know about an import that succeeded: warnings first, then notes (§8). */
export function importWarnings(
  header: readonly string[],
  rows: readonly CheckedRow[],
  cottages: readonly Cottage[],
): ImportWarning[] {
  const byNumber = new Map(cottages.map((c) => [c.number, c]));
  // Without the column there is nothing to check: one note instead of an unknown value on every row.
  const typesGiven = header.includes('RoomType');
  const typed = rows.flatMap((row): TypedRow[] => {
    const cottage = byNumber.get(row.cottageNumber);
    return typesGiven && cottage?.schedulable === true ? [{ ...row, cottage }] : [];
  });

  return [
    ...rows.filter((row) => !byNumber.has(row.cottageNumber)).map(unknownCottage),
    ...groupBy(typed.filter(isMismatch), (r) => `${String(r.cottageNumber)} ${r.roomType}`).map(
      mismatch,
    ),
    ...groupBy(
      typed.filter((row) => !ROOM_TYPES.has(row.roomType)),
      (row) => row.roomType,
    ).map(unknownRoomType),
    ...(typesGiven ? [] : [ROOM_TYPE_NOT_CHECKED]),
    ...unknownColumns(header.filter((column) => !KNOWN_COLUMNS.includes(column))),
  ];
}

interface TypedRow extends CheckedRow {
  readonly cottage: Cottage;
}
type Group<T> = readonly [T, ...T[]];

const isMismatch = ({ roomType, cottage }: TypedRow): boolean => {
  const type = ROOM_TYPES.get(roomType);
  return type !== undefined && type !== cottage.type;
};

const unknownCottage = ({ line, externalRef, cottageNumber }: CheckedRow): ImportWarning => ({
  level: 'WARNING',
  code: 'UNKNOWN_COTTAGE',
  message:
    `line ${String(line)}: ${externalRef} is in RoomID ${String(cottageNumber)}, which is not in the cottage table, ` +
    'so it gets no cleaning task',
});

const mismatch = (rows: Group<TypedRow>): ImportWarning => {
  const [{ cottage, roomType }] = rows;
  const [own, other] = cottage.type === 'STABLE' ? ['stable', 'premium'] : ['premium', 'stable'];
  return {
    level: 'WARNING',
    code: 'ROOM_TYPE_MISMATCH',
    message: `Cottage ${String(cottage.number)} is ${own}, but its RoomType "${roomType}" is ${other} (${linesOf(rows)})`,
  };
};

const unknownRoomType = (rows: Group<TypedRow>): ImportWarning => ({
  level: 'NOTE',
  code: 'UNKNOWN_ROOM_TYPE',
  message: `Unknown RoomType "${rows[0].roomType}", not checked (${linesOf(rows)})`,
});

const ROOM_TYPE_NOT_CHECKED: ImportWarning = {
  level: 'NOTE',
  code: 'ROOM_TYPE_NOT_CHECKED',
  message: 'The export has no RoomType column, so the cottage types were not checked',
};

const unknownColumns = (columns: readonly string[]): ImportWarning[] =>
  columns.length === 0
    ? []
    : [
        {
          level: 'NOTE',
          code: 'UNKNOWN_COLUMNS',
          message: `Unknown columns, ignored: ${columns.join(', ')}`,
        },
      ];

const linesOf = (rows: readonly CheckedRow[]): string =>
  `${rows.length === 1 ? 'line' : 'lines'} ${rows.map((row) => row.line).join(', ')}`;

/** Groups in the order of their first row. */
function groupBy<T>(items: readonly T[], keyOf: (item: T) => string): Group<T>[] {
  const groups = new Map<string, [T, ...T[]]>();
  for (const item of items) {
    const group = groups.get(keyOf(item));
    if (group === undefined) groups.set(keyOf(item), [item]);
    else group.push(item);
  }
  return [...groups.values()];
}
