import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { parseGuestList, type ImportWarning } from '../src/index.js';
import { cottages } from './support/cottages.js';

const fixture = (name: string): string =>
  readFileSync(
    new URL(`../../../tests/fixtures/rezlynx-guest-list${name}.sample.csv`, import.meta.url),
    'utf8',
  );

/** One export: `columns` in the header, one row per entry; a column without a value gets "0". */
const exportOf = (
  columns: readonly string[],
  ...rows: readonly Readonly<Record<string, string>>[]
): string =>
  [
    columns.join(','),
    ...rows.map((row) => columns.map((column) => `"${row[column] ?? '0'}",`).join('')),
  ].join('\n') + '\n';
const NEEDED = ['BookRef', 'Arrival', 'Departure', 'RoomID'];
const stay = (ref: number, roomId: string, roomType: string): Readonly<Record<string, string>> => ({
  BookRef: `TEST000${String(ref)}/1`,
  Arrival: '01/12/2026 00:00:00',
  Departure: '04/12/2026 00:00:00',
  RoomID: roomId,
  RoomType: roomType,
});
const warningsOf = (text: string): readonly ImportWarning[] =>
  parseGuestList(text, cottages).warnings;
const typed = (...rows: readonly Readonly<Record<string, string>>[]): readonly ImportWarning[] =>
  warningsOf(exportOf([...NEEDED, 'RoomType'], ...rows));

describe('import warnings (docs/domain-model.md §8)', () => {
  it.each(['', '-busy', '-reimport-before', '-reimport-after'])(
    'an ordinary export gives no warnings and no notes: sample "%s"',
    (name) => {
      expect(warningsOf(fixture(name))).toEqual([]);
    },
  );

  it('the warnings sample: warnings first, then notes, and every booking is still imported', () => {
    const { bookings, warnings } = parseGuestList(fixture('-warnings'), cottages);

    expect(warnings).toEqual([
      {
        level: 'WARNING',
        code: 'UNKNOWN_COTTAGE',
        message:
          'line 3: TEST0302/1 is in RoomID 13, which is not in the cottage table, so it gets no cleaning task',
      },
      {
        level: 'WARNING',
        code: 'ROOM_TYPE_MISMATCH',
        message: 'Cottage 3 is stable, but its RoomType "PREMIUM_4" is premium (line 4)',
      },
      {
        level: 'NOTE',
        code: 'UNKNOWN_ROOM_TYPE',
        message: 'Unknown RoomType "LODGE_2", not checked (lines 5, 8)',
      },
    ]);
    expect(bookings).toHaveLength(7);
    expect(bookings.map((b) => b.cottageNumber)).toContain(13);
  });

  it('names every booking in an unknown cottage', () => {
    const warnings = typed(stay(1, '13', 'STABLE'), stay(2, '16', 'STABLE'), stay(3, '13', 'X'));

    expect(warnings.map((w) => [w.code, w.message.split(',')[0]])).toEqual([
      ['UNKNOWN_COTTAGE', 'line 2: TEST0001/1 is in RoomID 13'],
      ['UNKNOWN_COTTAGE', 'line 3: TEST0002/1 is in RoomID 16'],
      ['UNKNOWN_COTTAGE', 'line 4: TEST0003/1 is in RoomID 13'],
    ]);
  });

  describe('RoomType', () => {
    it.each([
      ['STABLE', '1'],
      ['PREMIUM_4', '11'],
      ['PREMUIM_3', '12'], // RezLynx's own typo
    ])('accepts %s for cottage %s', (roomType, cottage) => {
      expect(typed(stay(1, cottage, roomType))).toEqual([]);
    });

    it.each([
      ['STABLE', '12', 'Cottage 12 is premium, but its RoomType "STABLE" is stable (line 2)'],
      ['PREMIUM_4', '1', 'Cottage 1 is stable, but its RoomType "PREMIUM_4" is premium (line 2)'],
      ['PREMUIM_3', '1', 'Cottage 1 is stable, but its RoomType "PREMUIM_3" is premium (line 2)'],
    ])('warns about %s for cottage %s', (roomType, cottage, message) => {
      expect(typed(stay(1, cottage, roomType))).toEqual([
        { level: 'WARNING', code: 'ROOM_TYPE_MISMATCH', message },
      ]);
    });

    it('warns once per cottage and value, with all lines', () => {
      const warnings = typed(
        stay(1, '1', 'PREMIUM_4'),
        stay(2, '2', 'PREMIUM_4'),
        stay(3, '1', 'PREMIUM_4'),
        stay(4, '1', 'PREMUIM_3'),
      );

      expect(warnings.map((w) => w.message)).toEqual([
        'Cottage 1 is stable, but its RoomType "PREMIUM_4" is premium (lines 2, 4)',
        'Cottage 2 is stable, but its RoomType "PREMIUM_4" is premium (line 3)',
        'Cottage 1 is stable, but its RoomType "PREMUIM_3" is premium (line 5)',
      ]);
    });

    it('any other value is a note, never a mismatch: also the correct spelling, never seen in an export', () => {
      expect(typed(stay(1, '1', 'PREMIUM_3'), stay(2, '12', 'stable'), stay(3, '12', ''))).toEqual(
        [
          'Unknown RoomType "PREMIUM_3", not checked (line 2)',
          'Unknown RoomType "stable", not checked (line 3)',
          'Unknown RoomType "", not checked (line 4)',
        ].map((message) => ({ level: 'NOTE', code: 'UNKNOWN_ROOM_TYPE', message })),
      );
    });

    it('is not checked for a cottage that is not schedulable (14)', () => {
      expect(typed(stay(1, '14', 'PREMIUM_4'), stay(2, '14', 'STAFF_HOUSE'))).toEqual([]);
    });

    it('a missing RoomType column is one note, and the bookings are imported', () => {
      const text = exportOf(NEEDED, stay(1, '1', ''), stay(2, '12', ''));

      expect(parseGuestList(text, cottages).bookings).toHaveLength(2);
      expect(warningsOf(text)).toEqual([
        {
          level: 'NOTE',
          code: 'ROOM_TYPE_NOT_CHECKED',
          message: 'The export has no RoomType column, so the cottage types were not checked',
        },
      ]);
    });
  });

  it('names unknown columns in one note, never their values', () => {
    const columns = [...NEEDED, 'RoomType', 'Email', 'CreatedBy', 'Notes'];
    const text = exportOf(columns, { ...stay(1, '1', 'STABLE'), Email: 'SECRET', Notes: 'SECRET' });

    expect(warningsOf(text)).toEqual([
      {
        level: 'NOTE',
        code: 'UNKNOWN_COLUMNS',
        message: 'Unknown columns, ignored: Email, Notes',
      },
    ]);
  });
});
