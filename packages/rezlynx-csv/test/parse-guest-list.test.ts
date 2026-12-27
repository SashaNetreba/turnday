import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { GuestListError, parseGuestList } from '../src/index.js';
import { guestListColumns } from '../src/parse-guest-list.js';
import { cottages } from './support/cottages.js';

/** The bookings only; the warnings are tested in import-warnings.test.ts. */
const bookingsOf = (text: string) => parseGuestList(text, cottages).bookings;

const sample = readFileSync(
  new URL('../../../tests/fixtures/rezlynx-guest-list.sample.csv', import.meta.url),
  'utf8',
);

const HEADER =
  'BookRef,GuestName,FolioID,Arrival,Departure,RoomID,RoomType,Package,FirstNightRate,TotalCost,VIP,GroupedBKLines,' +
  'RoomMoves,Adults,Children,Infants,MarketSegment,MediaSource,GDSRef,CRSRef1,Channel';

/** One data row as RezLynx writes it: every value quoted, a trailing comma. */
const row = (bookRef: string, roomId: string, arrival: string, departure: string): string =>
  [
    bookRef,
    'Guest X',
    '1',
    `${arrival} 00:00:00`,
    `${departure} 00:00:00`,
    roomId,
    'STABLE',
    'BAR_SC1',
    '99.000',
    '199.000',
    '0',
    'False',
    'False',
    '2',
    '0',
    '0',
    'DIRECT',
    'WEBSITE',
    'GDS99999',
    'CRS99999',
    'Profitroom',
  ]
    .map((v) => `"${v}"`)
    .join(',')
    .concat(',');

const csv = (...lines: string[]): string => lines.join('\n') + '\n';

describe('parseGuestList — RezLynx Guest List export (docs/domain-model.md §8)', () => {
  it('maps the anonymised sample to bookings: BookRef, RoomID, Arrival, Departure; status CONFIRMED', () => {
    // The same 12 bookings as the domain test "R1 / R2 / R3: RezLynx sample week 13–19 Nov 2026", in file order.
    const expected: [string, number, string, string][] = [
      ['TEST0001/1', 1, '2026-11-14', '2026-11-15'],
      ['TEST0002/1', 1, '2026-11-17', '2026-11-19'],
      ['TEST0003/1', 4, '2026-11-13', '2026-11-15'],
      ['TEST0004/1', 5, '2026-11-13', '2026-11-15'],
      ['TEST0005/1', 5, '2026-11-04', '2026-11-13'],
      ['TEST0004/2', 6, '2026-11-13', '2026-11-15'],
      ['TEST0006/1', 7, '2026-11-14', '2026-11-15'],
      ['TEST0006/2', 8, '2026-11-14', '2026-11-15'],
      ['TEST0006/3', 9, '2026-11-14', '2026-11-15'],
      ['TEST0007/1', 10, '2026-11-14', '2026-11-16'],
      ['TEST0003/2', 11, '2026-11-13', '2026-11-15'],
      ['TEST0003/3', 15, '2026-11-13', '2026-11-15'],
    ];

    expect(bookingsOf(sample)).toEqual(
      expected.map(([externalRef, cottageNumber, arrivalDate, departureDate]) => ({
        externalRef,
        cottageNumber,
        arrivalDate,
        departureDate,
        status: 'CONFIRMED',
      })),
    );
  });

  it('strips the UTF-8 BOM, so the first column is still read as BookRef', () => {
    const bom = String.fromCharCode(0xfeff);
    const bookings = bookingsOf(bom + csv(HEADER, row('A/1', '3', '01/12/2026', '04/12/2026')));

    expect(bookings.map((b) => b.externalRef)).toEqual(['A/1']);
  });

  it('tolerates the trailing empty field after the 21 header columns', () => {
    const line = row('A/1', '3', '01/12/2026', '04/12/2026');
    expect(line.endsWith(',')).toBe(true);

    expect(bookingsOf(csv(HEADER, line))).toHaveLength(1);
  });

  it('reads RoomID "1.0" as cottage 1', () => {
    const [booking] = bookingsOf(csv(HEADER, row('A/1', '1.0', '01/12/2026', '04/12/2026')));

    expect(booking?.cottageNumber).toBe(1);
  });

  it('reads dd/MM/yyyy dates as ISO dates, day first', () => {
    const [booking] = bookingsOf(csv(HEADER, row('A/1', '3', '02/11/2026', '12/11/2026')));

    expect(booking).toMatchObject({ arrivalDate: '2026-11-02', departureDate: '2026-11-12' });
  });

  it('fails with a clear message naming every missing required column', () => {
    const header = HEADER.replace('Departure,', '').replace('RoomID,', '');

    expect(() => bookingsOf(csv(header))).toThrow(GuestListError);
    expect(() => bookingsOf(csv(header))).toThrow('Missing required column(s): Departure, RoomID');
  });

  it('fails with the line number on a value it cannot read', () => {
    const text = csv(
      HEADER,
      row('A/1', '3', '01/12/2026', '04/12/2026'),
      row('B/1', 'x', '01/12/2026', '04/12/2026'),
    );

    expect(() => bookingsOf(text)).toThrow(GuestListError);
    expect(() => bookingsOf(text)).toThrow('line 3: RoomID "x" is not a cottage number');
  });

  it('fails with the line number on a date that is not dd/MM/yyyy or not a calendar day', () => {
    const notDdMm = csv(HEADER, row('A/1', '3', '2026-12-01', '04/12/2026'));
    const noSuchDay = csv(HEADER, row('A/1', '3', '01/12/2026', '31/02/2027'));

    expect(() => bookingsOf(notDdMm)).toThrow(
      'line 2: Arrival "2026-12-01 00:00:00" is not a dd/MM/yyyy date',
    );
    expect(() => bookingsOf(noSuchDay)).toThrow(
      'line 2: Departure "31/02/2027 00:00:00" is not a calendar day',
    );
  });

  it('fails on an empty file: no header, so every required column is missing', () => {
    const bomOnly = String.fromCharCode(0xfeff) + '\n';

    for (const empty of ['', bomOnly]) {
      expect(() => bookingsOf(empty)).toThrow(GuestListError);
      expect(() => bookingsOf(empty)).toThrow(
        'Missing required column(s): BookRef, Arrival, Departure, RoomID',
      );
    }
  });

  it('reads a header with no rows as an empty export', () => {
    expect(bookingsOf(csv(HEADER))).toEqual([]);
  });

  it('fails with the line number when Departure is before or on Arrival', () => {
    const before = csv(HEADER, row('A/1', '3', '04/12/2026', '01/12/2026'));
    const sameDay = csv(
      HEADER,
      row('A/1', '3', '01/12/2026', '04/12/2026'),
      row('B/1', '4', '04/12/2026', '04/12/2026'),
    );

    expect(() => bookingsOf(before)).toThrow(
      'line 2: Departure 01/12/2026 is not after Arrival 04/12/2026',
    );
    expect(() => bookingsOf(sameDay)).toThrow(
      'line 3: Departure 04/12/2026 is not after Arrival 04/12/2026',
    );
  });

  it('fails on the same BookRef twice, naming the ref and its lines', () => {
    const text = csv(
      HEADER,
      row('A/1', '3', '01/12/2026', '04/12/2026'),
      row('B/1', '4', '01/12/2026', '04/12/2026'),
      row('A/1', '5', '01/12/2026', '04/12/2026'),
    );

    expect(() => bookingsOf(text)).toThrow(GuestListError);
    expect(() => bookingsOf(text)).toThrow('Duplicate BookRef(s): A/1 (lines 2, 4)');
  });

  it('accepts refs with the same base and a different suffix: one group booking, several cottages', () => {
    const text = csv(
      HEADER,
      row('XX000900/1', '3', '01/12/2026', '04/12/2026'),
      row('XX000900/2', '4', '01/12/2026', '04/12/2026'),
    );

    expect(bookingsOf(text).map((b) => b.externalRef)).toEqual(['XX000900/1', 'XX000900/2']);
  });

  it('keeps a two-digit suffix whole: X/10 and X/1 are two bookings, and the suffix is not the cottage number', () => {
    const text = readFileSync(
      new URL(
        '../../../tests/fixtures/rezlynx-guest-list-two-digit-suffix.sample.csv',
        import.meta.url,
      ),
      'utf8',
    );
    const { bookings, warnings } = parseGuestList(text, cottages);

    expect(bookings.map((b) => [b.externalRef, b.cottageNumber])).toEqual([
      ['TEST0601/1', 2],
      ['TEST0601/10', 8],
    ]);
    expect(warnings).toEqual([]);
  });

  it('reports a malformed CSV (an unclosed quote) as a GuestListError', () => {
    const text = csv(HEADER, row('A/1', '3', '01/12/2026', '04/12/2026').replace('"A/1"', '"A/1'));

    expect(() => bookingsOf(text)).toThrow(GuestListError);
  });

  it('reads only BookRef, Arrival, Departure, RoomID and RoomType; every other column is skipped while parsing', () => {
    // csv-parse never builds an object field for a column mapped to false, so GuestName, rates, totals,
    // GDS/CRS refs and channel are never read into the records (§8, CLAUDE.md privacy).
    expect(guestListColumns(HEADER.split(','))).toEqual([
      'BookRef',
      false,
      false,
      'Arrival',
      'Departure',
      'RoomID',
      'RoomType', // only checked against the cottage table (§8): the bookings above have no such field
      ...Array<false>(14).fill(false),
    ]);
  });

  describe('the set and order of columns are not fixed', () => {
    const HEADER_23 = HEADER.replace('Infants,', 'Infants,CreatedDate,CreatedBy,');
    /** A direct booking in the longer export: rates with two decimals, no GDS/CRS ref, no channel, RezLynx's typo. */
    const VALUES: Readonly<Record<string, string>> = {
      BookRef: 'TEST0001/1',
      GuestName: 'Guest X',
      Arrival: '01/12/2026 00:00:00',
      Departure: '04/12/2026 00:00:00',
      RoomID: '12',
      RoomType: 'PREMUIM_3',
      FirstNightRate: '99.00',
      TotalCost: '199.00',
      CreatedDate: '05/10/2026 00:00:00',
      CreatedBy: 'STAFF1',
      GDSRef: '',
      CRSRef1: '',
      Channel: '',
    };
    const exportWith = (header: string): string =>
      csv(
        header,
        header
          .split(',')
          .map((column) => `"${VALUES[column] ?? '0'}",`)
          .join(''),
      );
    const booking = {
      externalRef: 'TEST0001/1',
      cottageNumber: 12,
      arrivalDate: '2026-12-01',
      departureDate: '2026-12-04',
      status: 'CONFIRMED',
    };

    it('reads a 23-column export: CreatedDate and CreatedBy after Infants', () => {
      expect(HEADER_23.split(',')).toHaveLength(23);
      expect(bookingsOf(exportWith(HEADER_23))).toEqual([booking]);
    });

    it('finds its columns by name when they come in another order', () => {
      const reversed = HEADER_23.split(',').reverse().join(',');

      expect(bookingsOf(exportWith(reversed))).toEqual([booking]);
    });

    it('needs only its four columns', () => {
      expect(bookingsOf(exportWith('RoomID,Departure,Arrival,BookRef'))).toEqual([booking]);
    });

    it.each(['BookRef', 'Arrival', 'Departure', 'RoomID'])(
      'fails on a 23-column export without %s, naming only that column',
      (column) => {
        const header = HEADER_23.split(',')
          .filter((c) => c !== column)
          .join(',');

        expect(() => bookingsOf(exportWith(header))).toThrow(
          new GuestListError(`Missing required column(s): ${column}`),
        );
      },
    );

    it('skips CreatedBy (staff logins) while parsing and returns nothing from it', () => {
      const columns = HEADER_23.split(',');

      expect(guestListColumns(columns)[columns.indexOf('CreatedBy')]).toBe(false);
      expect(JSON.stringify(bookingsOf(exportWith(HEADER_23)))).not.toContain('STAFF1');
    });
  });

  it('returns nothing from the private columns: no guest name, rate, total or GDS/CRS ref', () => {
    const serialised = JSON.stringify(
      bookingsOf(csv(HEADER, row('A/1', '3', '01/12/2026', '04/12/2026'))),
    );

    for (const privateValue of ['Guest X', '99.000', '199.000', 'GDS99999', 'CRS99999']) {
      expect(serialised).not.toContain(privateValue);
    }
  });
});
