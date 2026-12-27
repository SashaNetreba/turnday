import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { GuestListError, parseGuestList } from '../src/index.js';
import { cottages } from './support/cottages.js';

/** Cottage 3, two bookings without a cottage, and one in the unknown cottage 13. */
const sample = readFileSync(
  new URL('../../../tests/fixtures/rezlynx-guest-list-no-cottage.sample.csv', import.meta.url),
  'utf8',
);
const parse = (text: string) => parseGuestList(text, cottages);
/** The sample with one change; fails if there is nothing to change, so no test runs on an unchanged file by mistake. */
const sampleWith = (from: string, to: string): string => {
  expect(sample).toContain(from);
  return sample.replace(from, to);
};
const NO_COTTAGE_ROW = '"08/12/2026 00:00:00","11/12/2026 00:00:00","","STABLE"';

describe('R29 — a booking without a cottage', () => {
  it('R29: the import goes through, and only the bookings with a RoomID are returned', () => {
    expect(parse(sample).bookings.map((b) => [b.externalRef, b.cottageNumber])).toEqual([
      ['TEST0501/1', 3],
      ['TEST0504/1', 13],
    ]);
  });

  it('R29: each one gives a warning with ref, arrival, departure and RoomType, in file order, before the others', () => {
    const { warnings } = parse(sample);

    expect(warnings.slice(0, 2)).toEqual([
      {
        level: 'WARNING',
        code: 'NO_COTTAGE',
        message:
          'line 3: TEST0502/1 (08/12/2026 to 11/12/2026, RoomType "STABLE") has no cottage, so its cleaning is not planned',
        booking: {
          externalRef: 'TEST0502/1',
          arrivalDate: '2026-12-08',
          departureDate: '2026-12-11',
          roomType: 'STABLE',
        },
      },
      {
        level: 'WARNING',
        code: 'NO_COTTAGE',
        message:
          'line 4: TEST0503/1 (09/12/2026 to 12/12/2026, RoomType "PREMIUM_4") has no cottage, so its cleaning is not planned',
        booking: {
          externalRef: 'TEST0503/1',
          arrivalDate: '2026-12-09',
          departureDate: '2026-12-12',
          roomType: 'PREMIUM_4',
        },
      },
    ]);
    expect(warnings.map((w) => w.code)).toEqual(['NO_COTTAGE', 'NO_COTTAGE', 'UNKNOWN_COTTAGE']);
  });

  it('R29: without a RoomType column the warning has an empty RoomType', () => {
    const text = 'BookRef,Arrival,Departure,RoomID\n"TEST0001/1","08/12/2026","11/12/2026","",\n';

    expect(parse(text).warnings[0]).toMatchObject({
      code: 'NO_COTTAGE',
      message:
        'line 2: TEST0001/1 (08/12/2026 to 11/12/2026) has no cottage, so its cleaning is not planned',
      booking: { externalRef: 'TEST0001/1', roomType: '' },
    });
  });

  it.each(['x', ' ', '-'])(
    'R29: RoomID "%s" is not empty and still rejects the import',
    (roomId) => {
      const text = sampleWith(NO_COTTAGE_ROW, NO_COTTAGE_ROW.replace('""', `"${roomId}"`));

      expect(() => parse(text)).toThrow(
        new GuestListError(`line 3: RoomID "${roomId}" is not a cottage number`),
      );
    },
  );

  it('R29: a row cut off before its RoomID is not a booking without a cottage: it still rejects the import', () => {
    const text = 'BookRef,Arrival,Departure,RoomID\n"TEST0001/1","08/12/2026","11/12/2026"\n';

    expect(() => parse(text)).toThrow(GuestListError);
  });

  it('R29: an unknown cottage keeps its own warning and stays in the bookings', () => {
    const { bookings, warnings } = parse(sample);

    expect(bookings.map((b) => b.cottageNumber)).toContain(13);
    expect(warnings.filter((w) => w.code === 'UNKNOWN_COTTAGE').map((w) => w.message)).toEqual([
      'line 5: TEST0504/1 is in RoomID 13, which is not in the cottage table, so it gets no cleaning task',
    ]);
  });

  it.each([
    [
      'an arrival that is not a date',
      '"08/12/2026 00:00:00"',
      '"2026-12-08"',
      'line 3: Arrival "2026-12-08" is not a dd/MM/yyyy date',
    ],
    [
      'a departure that is not a date',
      '"11/12/2026 00:00:00"',
      '"31/02/2027 00:00:00"',
      'line 3: Departure "31/02/2027 00:00:00" is not a calendar day',
    ],
    [
      'a departure on the arrival day',
      '"11/12/2026 00:00:00"',
      '"08/12/2026 00:00:00"',
      'line 3: Departure 08/12/2026 is not after Arrival 08/12/2026',
    ],
    [
      'a BookRef that is already in the file',
      '"TEST0502/1"',
      '"TEST0501/1"',
      'Duplicate BookRef(s): TEST0501/1 (lines 2, 3)',
    ],
  ])('R29: without a cottage, %s still rejects the import', (_what, from, to, message) => {
    expect(() => parse(sampleWith(from, to))).toThrow(new GuestListError(message));
  });
});
