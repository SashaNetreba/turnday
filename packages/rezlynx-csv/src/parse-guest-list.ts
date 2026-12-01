import { localDate, type Booking, type LocalDate } from '@turnday/domain';
import { CsvError, parse } from 'csv-parse/sync';

/** The only columns read from the export (docs/domain-model.md §8). Every other column is skipped while parsing. */
const REQUIRED = ['BookRef', 'Arrival', 'Departure', 'RoomID'] as const;
type Column = (typeof REQUIRED)[number];
type GuestListRecord = Readonly<Record<Column, string>>;
/** A record with the file line it ends on, for error messages. */
interface Row {
  readonly record: GuestListRecord;
  readonly line: number;
}

/** The export can't be imported: a missing column, a malformed file or a value that can't be read. */
export class GuestListError extends Error {
  override readonly name = 'GuestListError';
}

const isRequired = (header: string): header is Column =>
  (REQUIRED as readonly string[]).includes(header);

/**
 * csv-parse column mapping: a required column keeps its name; every other column maps to `false`, so its values
 * never reach a record — GuestName, rates, totals, GDS/CRS refs and channel are never read (§8, CLAUDE.md privacy).
 * Exported for the privacy test.
 */
export function guestListColumns(header: readonly string[]): (Column | false)[] {
  const missing = REQUIRED.filter((column) => !header.includes(column));
  if (missing.length > 0) {
    throw new GuestListError(`Missing required column(s): ${missing.join(', ')}`);
  }
  return header.map((h) => (isRequired(h) ? h : false));
}

/**
 * RezLynx Guest List CSV (UTF-8 with BOM, quoted values, a trailing comma on every row) → bookings.
 * The report has no status column, so every booking is CONFIRMED (§8). RoomType isn't read: the cottage table is
 * the source of truth, and the type check and warnings come with the full importer (TURN-9).
 */
export function parseGuestList(csv: string): Booking[] {
  // No header line at all (csv-parse never calls `columns` then): every required column is missing (§8).
  // trim() also strips a lone BOM (U+FEFF counts as whitespace), so a BOM-only file is empty too.
  if (csv.trim() === '') guestListColumns([]);

  let rows: Row[];
  try {
    rows = parse<Row, GuestListRecord>(csv, {
      bom: true,
      columns: guestListColumns,
      relax_column_count: true, // the trailing comma: one empty field beyond the header
      skip_empty_lines: true,
      on_record: (record, { lines }) => ({ record, line: lines }),
    });
  } catch (error) {
    if (error instanceof GuestListError) throw error;
    if (error instanceof CsvError) throw new GuestListError(`Malformed CSV: ${error.message}`);
    throw error;
  }

  rejectDuplicateRefs(rows);

  return rows.map(({ record, line }) => {
    const at = (message: string): GuestListError =>
      new GuestListError(`line ${String(line)}: ${message}`);
    const arrivalDate = dateOf('Arrival', record.Arrival, at);
    const departureDate = dateOf('Departure', record.Departure, at);
    // §8: rejected here, not left to the domain to ignore (R1), so the booking is never dropped unseen.
    if (departureDate <= arrivalDate) {
      throw at(
        `Departure ${dayOf(record.Departure)} is not after Arrival ${dayOf(record.Arrival)}`,
      );
    }
    return {
      externalRef: record.BookRef,
      cottageNumber: cottageNumberOf(record.RoomID, at),
      arrivalDate,
      departureDate,
      status: 'CONFIRMED',
    };
  });
}

/** §8: the same BookRef twice in one file. `X/1` and `X/2` are different refs (one group booking, two cottages). */
function rejectDuplicateRefs(rows: readonly Row[]): void {
  const linesByRef = new Map<string, number[]>();
  for (const { record, line } of rows) {
    linesByRef.set(record.BookRef, [...(linesByRef.get(record.BookRef) ?? []), line]);
  }
  const duplicates = [...linesByRef]
    .filter(([, lines]) => lines.length > 1)
    .map(([ref, lines]) => `${ref} (lines ${lines.join(', ')})`);
  if (duplicates.length > 0) {
    throw new GuestListError(`Duplicate BookRef(s): ${duplicates.join('; ')}`);
  }
}

/** `01/12/2026 00:00:00` → `01/12/2026`, for messages in the export's own format. */
const dayOf = (value: string): string => value.split(' ')[0] ?? value;

/** `1` or `1.0` → 1 (§8). */
function cottageNumberOf(value: string, at: (message: string) => GuestListError): number {
  if (!/^\d+(\.0+)?$/.test(value)) throw at(`RoomID "${value}" is not a cottage number`);
  return Number.parseInt(value, 10);
}

/** `dd/MM/yyyy HH:mm:ss`, the time always 00:00:00 → the date only (§8). */
function dateOf(
  column: 'Arrival' | 'Departure',
  value: string,
  at: (message: string) => GuestListError,
): LocalDate {
  const match = /^(\d{2})\/(\d{2})\/(\d{4})(?: \d{2}:\d{2}:\d{2})?$/.exec(value);
  if (match === null) throw at(`${column} "${value}" is not a dd/MM/yyyy date`);
  const [, day, month, year] = match;
  try {
    return localDate(`${String(year)}-${String(month)}-${String(day)}`);
  } catch {
    throw at(`${column} "${value}" is not a calendar day`);
  }
}
