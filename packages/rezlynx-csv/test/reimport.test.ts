// The four changes verified on real exports (ADR 0007), replayed with invented bookings: two CSV files → bookings →
// the domain's comparison. The second file has 23 columns, the first 21, as real exports may differ too (§8).
import { readFileSync } from 'node:fs';

import { compareImports, localDate } from '@turnday/domain';
import { expect, it } from 'vitest';

import { parseGuestList } from '../src/index.js';
import { cottages } from './support/cottages.js';

const importOf = (name: string) =>
  parseGuestList(
    readFileSync(
      new URL(
        `../../../tests/fixtures/rezlynx-guest-list-reimport-${name}.sample.csv`,
        import.meta.url,
      ),
      'utf8',
    ),
    cottages,
  ).bookings;

it('two exports of December: departure moved, cottage changed, stay shifted, booking cancelled, booking added', () => {
  const result = compareImports({
    previous: importOf('before'),
    current: importOf('after'),
    period: { from: localDate('2026-12-01'), to: localDate('2026-12-31') },
  });

  expect(result.changed).toMatchObject([
    {
      before: { externalRef: 'TEST0202/1', departureDate: '2026-12-06' },
      after: { externalRef: 'TEST0202/1', departureDate: '2026-12-08' },
      datesChanged: true,
      cottageChanged: false,
    },
    {
      // RoomMoves is "False" in both files, as in the real exports: only RoomID shows the move.
      before: { externalRef: 'TEST0203/1', cottageNumber: 3 },
      after: { externalRef: 'TEST0203/1', cottageNumber: 7 },
      datesChanged: false,
      cottageChanged: true,
    },
    {
      before: { externalRef: 'TEST0204/1', arrivalDate: '2026-12-07', departureDate: '2026-12-10' },
      after: { externalRef: 'TEST0204/1', arrivalDate: '2026-12-14', departureDate: '2026-12-17' },
      datesChanged: true,
      cottageChanged: false,
    },
  ]);
  expect(result.cancelled.map((b) => b.externalRef)).toEqual(['TEST0205/1']);
  expect(result.added.map((b) => b.externalRef)).toEqual(['TEST0207/1']);
  expect(result.unchanged.map((b) => b.externalRef)).toEqual([
    'TEST0201/1',
    'TEST0206/1',
    'TEST0206/2',
  ]);
  expect(result.notCovered).toEqual([]);
});
