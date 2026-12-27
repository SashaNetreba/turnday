import { localDate, type Booking, type Cottage, type LocalDate } from '@turnday/domain';
import { CsvError, parse } from 'csv-parse/sync';

import {
  importWarnings,
  noCottageWarning,
  type CheckedRow,
  type ImportWarning,
} from './import-warnings.js';

/** The import fails without these columns (docs/domain-model.md §8). */
const REQUIRED = ['BookRef', 'Arrival', 'Departure', 'RoomID'] as const;
/** The only columns read. RoomType is optional and only checked, never stored. Every other one is skipped while parsing. */
const READ = [...REQUIRED, 'RoomType'] as const;
type Column = (typeof READ)[number];
type GuestListRecord = Readonly<
  Record<(typeof REQUIRED)[number], string> & Partial<Record<'RoomType', string>>
>;
/** A record with the file line it ends on, for error messages. */
interface Row {
  readonly record: GuestListRecord;
  readonly line: number;
}

/** The export can't be imported: a missing column, a malformed file or a value that can't be read. */
export class GuestListError extends Error {
  override readonly name = 'GuestListError';
}

export interface GuestListImport {
  readonly bookings: readonly Booking[];
  readonly warnings: readonly ImportWarning[];
}

const isRead = (header: string): header is Column => (READ as readonly string[]).includes(header);

/**
 * csv-parse column mapping: a column we read keeps its name; every other column maps to `false`, so its values never
 * reach a record — GuestName, CreatedBy, rates, totals, GDS/CRS refs and channel are never read (§8, CLAUDE.md privacy).
 * Exported for the privacy test.
 */
export function guestListColumns(header: readonly string[]): (Column | false)[] {
  const missing = REQUIRED.filter((column) => !header.includes(column));
  if (missing.length > 0) {
    throw new GuestListError(`Missing required column(s): ${missing.join(', ')}`);
  }
  return header.map((h) => (isRead(h) ? h : false));
}

/**
 * RezLynx Guest List CSV (UTF-8 with BOM, quoted values, a trailing comma on every row) → bookings, and warnings about
 * what doesn't match the cottage table. The report has no status column, so every booking is CONFIRMED (§8). A booking in
 * an unknown cottage is returned too: the domain gives it no task (R3), and the warning names it. A booking without a
 * cottage is only in the warnings (R29).
 */
export function parseGuestList(csv: string, cottages: readonly Cottage[]): GuestListImport {
  // No header line at all (csv-parse never calls `columns` then): every required column is missing (§8).
  // trim() also strips a lone BOM (U+FEFF counts as whitespace), so a BOM-only file is empty too.
  if (csv.trim() === '') guestListColumns([]);

  let header: readonly string[] = [];
  let rows: Row[];
  try {
    rows = parse<Row, GuestListRecord>(csv, {
      bom: true,
      columns: (names: string[]) => {
        header = names;
        return guestListColumns(names);
      },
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

  const bookings: Booking[] = [];
  const checkedRows: CheckedRow[] = [];
  const noCottage: ImportWarning[] = [];
  for (const { record, line } of rows) {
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
    const externalRef = record.BookRef;
    const roomType = record.RoomType ?? '';
    // R29: only an empty RoomID means "no cottage yet"; every other unreadable value still fails the import.
    if (record.RoomID === '') {
      noCottage.push(noCottageWarning(line, { externalRef, arrivalDate, departureDate, roomType }));
      continue;
    }
    const cottageNumber = cottageNumberOf(record.RoomID, at);
    bookings.push({ externalRef, cottageNumber, arrivalDate, departureDate, status: 'CONFIRMED' });
    checkedRows.push({ line, externalRef, cottageNumber, roomType });
  }
  return { bookings, warnings: [...noCottage, ...importWarnings(header, checkedRows, cottages)] };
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
