import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import type {
  Booking,
  BookingStatus,
  CompareImportsInput,
  ExportRange,
  ImportComparison,
  LocalDate,
  TimeOverride,
} from '../../src/index.js';
import {
  addDays,
  compareImports,
  deriveCleaningTasks,
  localDate,
  localTime,
} from '../../src/index.js';
import {
  booking,
  bookingArb,
  propertyBase,
  seedConfig,
  seedCottages,
} from '../support/bookings.js';

/** The nights from 1 Dec up to, not including, 31 Dec (R17). */
const december: ExportRange = { from: localDate('2026-12-01'), to: localDate('2026-12-31') };
const nothing: ImportComparison = {
  unchanged: [],
  changed: [],
  added: [],
  cancelled: [],
  notCovered: [],
};
const compare = (previous: Booking[], current: Booking[], range = december): ImportComparison =>
  compareImports({ previous, current, range });

describe('R16 — bookings in both imports', () => {
  const before = booking('A/1', 3, '2026-12-04', '2026-12-07');

  it('R16: the same dates and cottage are unchanged', () => {
    expect(compare([before], [{ ...before }])).toEqual({ ...nothing, unchanged: [before] });
  });

  it.each([
    ['another departure', 3, '2026-12-04', '2026-12-08', true, false],
    ['another arrival', 3, '2026-12-03', '2026-12-07', true, false],
    ['the whole stay moved', 3, '2026-12-14', '2026-12-17', true, false],
    ['another cottage', 4, '2026-12-04', '2026-12-07', false, true],
    ['other dates and another cottage', 4, '2026-12-04', '2026-12-08', true, true],
  ])('R16: changed: %s', (_what, cottage, arrival, departure, datesChanged, cottageChanged) => {
    const after = booking('A/1', cottage, arrival, departure);

    expect(compare([before], [after])).toEqual({
      ...nothing,
      changed: [{ before, after, datesChanged, cottageChanged }],
    });
  });

  it('R16: a stay moved outside the range is still changed, not cancelled, when the new import has it', () => {
    const after = booking('A/1', 3, '2027-01-04', '2027-01-07');

    expect(compare([before], [after]).changed).toHaveLength(1);
  });

  it('R16: a different status or check-out / check-in time is not a change', () => {
    const after: Booking = {
      ...before,
      status: 'CHECKED_OUT',
      checkoutTime: localTime('11:00'),
      checkinTime: localTime('15:00'),
    };

    expect(compare([before], [after])).toEqual({ ...nothing, unchanged: [after] });
  });

  it('R16: refs that differ only in the suffix are different bookings', () => {
    const second = booking('A/2', 4, '2026-12-04', '2026-12-07');

    expect(compare([before, second], [before])).toEqual({
      ...nothing,
      unchanged: [before],
      cancelled: [second],
    });
  });
});

describe('R16 — bookings in one import only', () => {
  it('R16: a ref only in the new import is added', () => {
    const b = booking('D/1', 6, '2026-12-15', '2026-12-18');

    expect(compare([], [b])).toEqual({ ...nothing, added: [b] });
  });

  it.each([
    ['inside the range', '2026-12-10', '2026-12-12'],
    ['departs the day after "from"', '2026-11-28', '2026-12-02'],
    ['arrives the day before "to"', '2026-12-30', '2027-01-03'],
    ['in house for the whole range', '2026-11-20', '2027-01-10'],
  ])('R16: a missing booking the range lists is cancelled: %s', (_what, arrival, departure) => {
    const b = booking('B/1', 5, arrival, departure);

    expect(compare([b], [])).toEqual({ ...nothing, cancelled: [b] });
  });

  it.each([
    ['departs on "from"', '2026-11-27', '2026-12-01'],
    ['arrives on "to"', '2026-12-31', '2027-01-03'],
  ])('R16: a missing booking outside the range is not covered: %s', (_what, arrival, departure) => {
    const b = booking('C/1', 6, arrival, departure);

    expect(compare([b], [])).toEqual({ ...nothing, notCovered: [b] });
  });
});

describe('R16 — status CANCELLED counts as absent', () => {
  const active = booking('A/1', 3, '2026-12-04', '2026-12-07');
  const cancelled = booking('A/1', 3, '2026-12-04', '2026-12-07', 'CANCELLED');

  it('R16: cancelled before and active now is added', () => {
    expect(compare([cancelled], [active])).toEqual({ ...nothing, added: [active] });
  });

  it('R16: active before and marked cancelled now is cancelled', () => {
    expect(compare([active], [cancelled])).toEqual({ ...nothing, cancelled: [active] });
  });

  it('R16: cancelled before and still missing is not reported again', () => {
    expect(compare([cancelled], [])).toEqual(nothing);
  });
});

describe('R16 — order and invalid input', () => {
  it('R16: each list is in plain string order of the ref', () => {
    const stay = (ref: string): Booking => booking(ref, 3, '2026-12-04', '2026-12-07');
    const early = (ref: string): Booking => booking(ref, 3, '2026-11-20', '2026-12-01');
    const moved = (ref: string): Booking => booking(ref, 4, '2026-12-04', '2026-12-07');
    const refs = (list: readonly Booking[]): string[] => list.map((b) => b.externalRef);

    const result = compare(
      [...['U/2', 'U/10', 'M/2', 'M/10', 'X/2', 'X/10'].map(stay), ...['N/2', 'N/10'].map(early)],
      [...['U/2', 'U/10', 'P/2', 'P/10'].map(stay), ...['M/2', 'M/10'].map(moved)],
    );

    expect(refs(result.unchanged)).toEqual(['U/10', 'U/2']);
    expect(refs(result.changed.map((c) => c.after))).toEqual(['M/10', 'M/2']);
    expect(refs(result.added)).toEqual(['P/10', 'P/2']);
    expect(refs(result.cancelled)).toEqual(['X/10', 'X/2']);
    expect(refs(result.notCovered)).toEqual(['N/10', 'N/2']);
  });

  it('R16: the same ref twice in one import is invalid, naming the import and the ref', () => {
    const a = booking('A/1', 3, '2026-12-04', '2026-12-07');
    const b = booking('B/1', 4, '2026-12-04', '2026-12-07');

    expect(() => compare([a, b, a], [a])).toThrow('Invalid imports: previous: A/1 (twice)');
    expect(() => compare([a], [b, b])).toThrow('Invalid imports: current: B/1 (twice)');
  });

  it('R16: a range without a night is invalid ("to" on or before "from"); one night is valid', () => {
    const day = localDate('2026-12-04');

    expect(() => compare([], [], { from: day, to: localDate('2026-12-03') })).toThrow(
      'Invalid imports: range 2026-12-04 – 2026-12-03 has no night',
    );
    expect(() => compare([], [], { from: day, to: day })).toThrow(
      'Invalid imports: range 2026-12-04 – 2026-12-04 has no night',
    );
    expect(compare([], [], { from: day, to: localDate('2026-12-05') })).toEqual(nothing);
  });
});

describe('R16 — overrides stay with their booking', () => {
  it('R5a / R16: after a date change and a cottage move, both overrides still act on the same refs', () => {
    const previous = [
      booking('A/1', 3, '2026-12-04', '2026-12-09'),
      booking('B/1', 3, '2026-12-09', '2026-12-14'),
    ];
    const current = [
      booking('A/1', 4, '2026-12-04', '2026-12-10'),
      booking('B/1', 4, '2026-12-10', '2026-12-15'),
    ];
    const overrides: TimeOverride[] = [
      { bookingRef: 'A/1', kind: 'LATE_CHECKOUT', time: localTime('12:00') },
      { bookingRef: 'B/1', kind: 'EARLY_CHECKIN', time: localTime('15:00') },
    ];

    const { changed } = compare(previous, current);
    const tasks = deriveCleaningTasks(
      changed.map((c) => c.after),
      seedCottages(),
      { start: localDate('2026-12-07') },
      seedConfig(),
      overrides,
    );

    expect(changed.map((c) => [c.datesChanged, c.cottageChanged])).toEqual([
      [true, true],
      [true, true],
    ]);
    expect(tasks).toMatchObject([
      {
        bookingRef: 'A/1',
        cottageNumber: 4,
        earliestStart: '2026-12-10T12:00',
        deadline: '2026-12-10T15:00',
      },
    ]);
  });
});

describe('R16 — properties', () => {
  const COMMON = [
    ...(['keep', 'drop', 'arrival', 'departure', 'shift', 'move', 'move + dates'] as const),
  ];
  type Change = (typeof COMMON)[number] | 'cancel' | 'reactivate';
  const applyChange = (b: Booking, change: Change): Booking[] => {
    switch (change) {
      case 'keep':
        return [b];
      case 'drop':
        return [];
      case 'arrival':
        return [{ ...b, arrivalDate: addDays(b.arrivalDate, -1) }];
      case 'departure':
        return [{ ...b, departureDate: addDays(b.departureDate, 1) }];
      case 'shift':
        return [
          {
            ...b,
            arrivalDate: addDays(b.arrivalDate, 7),
            departureDate: addDays(b.departureDate, 7),
          },
        ];
      case 'move':
        return [{ ...b, cottageNumber: b.cottageNumber + 1 }];
      case 'move + dates':
        return [
          {
            ...b,
            cottageNumber: b.cottageNumber + 1,
            departureDate: addDays(b.departureDate, 1),
          },
        ];
      case 'cancel':
        return [{ ...b, status: 'CANCELLED' }];
      case 'reactivate':
        return [{ ...b, status: 'CONFIRMED' }];
    }
  };
  const rangeArb = fc
    .record({ from: fc.integer({ min: -10, max: 10 }), nights: fc.integer({ min: 1, max: 25 }) })
    .map(({ from, nights }): ExportRange => ({
      from: addDays(propertyBase, from),
      to: addDays(propertyBase, from + nights),
    }));
  /**
   * As the importer returns them: at least one night (§8). Real exports drop cancelled rows, so CANCELLED is rare
   * (1 in 10); the focused branches below make sure each CANCELLED transition still occurs.
   */
  const importedArb = fc
    .record({
      b: bookingArb(),
      status: fc.oneof(
        { weight: 9, arbitrary: fc.constantFrom<BookingStatus>('CONFIRMED', 'CHECKED_OUT') },
        { weight: 1, arbitrary: fc.constant<BookingStatus>('CANCELLED') },
      ),
    })
    .map(({ b, status }): Booking => ({
      ...b,
      status,
      departureDate: b.departureDate > b.arrivalDate ? b.departureDate : addDays(b.arrivalDate, 1),
    }));
  /** The new import is derived from the previous one, so most refs are in both; the last few are only in the new one. */
  const broadArb = fc
    .uniqueArray(importedArb, { minLength: 5, maxLength: 30, selector: (b) => b.externalRef })
    .chain((all) => {
      const previous = all.slice(3);
      return fc.record({
        previous: fc.constant(previous),
        current: fc
          .array(fc.constantFrom(...COMMON), {
            minLength: previous.length,
            maxLength: previous.length,
          })
          .map((changes) => [
            ...previous.flatMap((b, i) => applyChange(b, changes[i] ?? 'keep')),
            ...all.slice(0, 3),
          ]),
        range: rangeArb,
      });
    });
  /** `input` plus one booking that has `status` in the previous import and then gets `change`. */
  const withBooking = (
    input: CompareImportsInput,
    b: Booking,
    status: BookingStatus,
    change: Change,
  ): CompareImportsInput => {
    const focus: Booking = { ...b, externalRef: 'FOCUS/1', status };
    return {
      ...input,
      previous: [...input.previous, focus],
      current: [...input.current, ...applyChange(focus, change)],
    };
  };
  /** Focused: every way a CANCELLED booking can appear. */
  const cancelledArb = fc
    .record({
      input: broadArb,
      b: importedArb,
      transition: fc.constantFrom<[BookingStatus, Change]>(
        ['CONFIRMED', 'cancel'],
        ['CANCELLED', 'reactivate'],
        ['CANCELLED', 'drop'],
        ['CANCELLED', 'keep'],
      ),
    })
    .map(({ input, b, transition: [status, change] }) => withBooking(input, b, status, change));
  /** Focused: a missing booking that leaves on "from" or arrives on "to" (not listed), or has just one night inside. */
  const edgeArb = fc
    .record({
      input: broadArb,
      b: importedArb,
      edge: fc.constantFrom(
        'leaves on from',
        'leaves after from',
        'arrives on to',
        'arrives before to',
      ),
      slack: fc.integer({ min: 1, max: 10 }),
    })
    .map(({ input, b, edge, slack }): CompareImportsInput => {
      const from = {
        'leaves on from': b.departureDate,
        'leaves after from': addDays(b.departureDate, -1),
        'arrives on to': addDays(b.arrivalDate, -slack),
        'arrives before to': addDays(b.arrivalDate, -slack),
      }[edge];
      const to = {
        'leaves on from': addDays(b.departureDate, slack),
        'leaves after from': addDays(b.departureDate, slack),
        'arrives on to': b.arrivalDate,
        'arrives before to': addDays(b.arrivalDate, 1),
      }[edge];
      return { ...withBooking(input, b, 'CONFIRMED', 'drop'), range: { from, to } };
    });
  const importsArb: fc.Arbitrary<CompareImportsInput> = fc.oneof(
    { weight: 1, arbitrary: broadArb },
    { weight: 2, arbitrary: cancelledArb },
    { weight: 2, arbitrary: edgeArb },
  );

  const isActive = (b: Booking): boolean => b.status !== 'CANCELLED';
  const sortedRefs = (bookings: readonly Booking[]): string[] =>
    bookings.map((b) => b.externalRef).sort();
  const activeRefs = (bookings: readonly Booking[]): string[] =>
    bookings.filter(isActive).map((b) => b.externalRef);
  /** Every day from `first` to `last`, both included. */
  const days = (first: LocalDate, last: LocalDate): LocalDate[] =>
    first > last ? [] : [first, ...days(addDays(first, 1), last)];

  it('R16: every booking active in at least one import is in exactly one list', () => {
    fc.assert(
      fc.property(importsArb, (input) => {
        const r = compareImports(input);
        const listed = [
          ...[...r.unchanged, ...r.added, ...r.cancelled, ...r.notCovered],
          ...r.changed.map((c) => c.after),
        ].map((b) => b.externalRef);
        const expected = new Set([...activeRefs(input.previous), ...activeRefs(input.current)]);

        expect(listed.sort()).toEqual([...expected].sort());
      }),
    );
  });

  it('R16: a missing booking is cancelled exactly when at least one night of its stay is in the range, else not covered', () => {
    fc.assert(
      fc.property(importsArb, (input) => {
        const now = new Set(activeRefs(input.current));
        const missing = input.previous.filter((b) => isActive(b) && !now.has(b.externalRef));
        // Counted night by night: the night of the arrival is in, the day of the departure is not.
        const nights = (first: LocalDate, end: LocalDate): LocalDate[] =>
          days(first, addDays(end, -1));
        const covered = new Set(nights(input.range.from, input.range.to));
        const isCovered = (b: Booking): boolean =>
          nights(b.arrivalDate, b.departureDate).some((night) => covered.has(night));

        const r = compareImports(input);

        expect(r.cancelled.map((b) => b.externalRef)).toEqual(
          sortedRefs(missing.filter(isCovered)),
        );
        expect(r.notCovered.map((b) => b.externalRef)).toEqual(
          sortedRefs(missing.filter((b) => !isCovered(b))),
        );
      }),
    );
  });

  it('R16: a booking active in both is marked for exactly the fields that differ, else unchanged', () => {
    fc.assert(
      fc.property(importsArb, (input) => {
        const inBoth = input.previous.filter(isActive).flatMap((before) => {
          const after = input.current.find((b) => b.externalRef === before.externalRef);
          return after !== undefined && isActive(after) ? [{ before, after }] : [];
        });
        const expected = inBoth
          .map(({ before, after }) => ({
            ref: before.externalRef,
            dates:
              `${before.arrivalDate}/${before.departureDate}` !==
              `${after.arrivalDate}/${after.departureDate}`,
            cottage: before.cottageNumber !== after.cottageNumber,
          }))
          .sort((a, b) => (a.ref < b.ref ? -1 : 1));

        const r = compareImports(input);

        expect(
          r.changed.map((c) => ({
            ref: c.after.externalRef,
            dates: c.datesChanged,
            cottage: c.cottageChanged,
          })),
        ).toEqual(expected.filter((e) => e.dates || e.cottage));
        expect(r.unchanged.map((b) => b.externalRef)).toEqual(
          expected.filter((e) => !e.dates && !e.cottage).map((e) => e.ref),
        );
      }),
    );
  });

  it('R16: importing the same bookings again changes nothing', () => {
    fc.assert(
      fc.property(importsArb, ({ previous, range }) => {
        const r = compareImports({ previous, current: previous, range });

        expect({ ...r, unchanged: [] }).toEqual(nothing);
        expect(r.unchanged.map((b) => b.externalRef)).toEqual(activeRefs(previous).sort());
      }),
    );
  });

  it('R16: the order of the bookings never changes the result', () => {
    const shuffled = (list: readonly Booking[]): fc.Arbitrary<Booking[]> =>
      fc.shuffledSubarray([...list], { minLength: list.length, maxLength: list.length });
    fc.assert(
      fc.property(
        importsArb.chain((input) =>
          fc.tuple(fc.constant(input), shuffled(input.previous), shuffled(input.current)),
        ),
        ([input, previous, current]) => {
          expect(compareImports({ ...input, previous, current })).toEqual(compareImports(input));
        },
      ),
    );
  });
});
