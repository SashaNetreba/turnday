import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import type {
  Booking,
  CleaningTask,
  ExportRange,
  ExportRangeCheck,
  Housekeeper,
  WeekSchedule,
} from '../../src/index.js';
import {
  addDays,
  checkExportRange,
  daysOf,
  deriveCleaningTasks,
  isListed,
  localDate,
  localTime,
  rangeNeededFor,
  scheduleWeek,
} from '../../src/index.js';
import {
  booking,
  bookingArb,
  departure,
  propertyBase,
  seedConfig,
  seedCottages,
} from '../support/bookings.js';
import { availableAllWeek, housekeeper } from '../support/teams.js';

const cottages = seedCottages();
const config = seedConfig(); // workdayStart 10:00, STABLE 270, PREMIUM 300, check-in 16:00
const week = { start: localDate('2026-12-28') }; // Mon 28 Dec 2026 – Sun 3 Jan 2027

const range = (from: string, to: string): ExportRange => ({
  from: localDate(from),
  to: localDate(to),
});
/** The tightest range that is enough for the week (R17 example). */
const needed = range('2026-12-27', '2027-01-05');
const check = (exported: ExportRange, bookings: readonly Booking[] = []): ExportRangeCheck =>
  checkExportRange({ bookings, range: exported, week });
const nothingFound: ExportRangeCheck = { needed, startsTooLate: false, endsTooEarly: false };

/** The week's schedule for one regular housekeeper, from the bookings an export with this range lists. */
const scheduleFrom = (all: readonly Booking[], exported: ExportRange): WeekSchedule =>
  scheduleWeek({
    tasks: deriveCleaningTasks(
      all.filter((b) => isListed(b, exported)),
      cottages,
      week,
      config,
    ),
    housekeepers: [housekeeper('A')],
    availability: availableAllWeek(week, ['A']),
    week,
    config,
  });
const planned = (tasks: readonly CleaningTask[]): [number, string][] =>
  tasks.map((t) => [t.cottageNumber, t.plannedDate]);

describe('R17 — which bookings an export lists', () => {
  const december = range('2026-12-10', '2026-12-20');

  it.each([
    ['departs on "from"', '2026-12-08', '2026-12-10', false],
    ['departs the day after "from"', '2026-12-08', '2026-12-11', true],
    ['arrives the day before "to"', '2026-12-19', '2026-12-22', true],
    ['arrives on "to"', '2026-12-20', '2026-12-22', false],
    ['is in house for the whole range', '2026-12-01', '2026-12-31', true],
  ])('R17: a booking that %s', (_what, arrival, out, listed) => {
    expect(isListed(booking('A/1', 3, arrival, out), december)).toBe(listed);
  });
});

describe('R17 — is the range enough for the week?', () => {
  it.each([
    ['2026-12-28', true], // the week start: Monday's departures are not listed
    ['2026-12-27', false], // week start − 1: they are
    ['2026-12-20', false],
  ])('R17: an export from %s starts too late: %s', (from, startsTooLate) => {
    expect(check(range(from, '2027-01-11'))).toEqual({ ...nothingFound, startsTooLate });
  });

  it.each([
    ['2027-01-04', true], // week start + 7: arrivals on Mon 4 Jan are not listed
    ['2027-01-05', false], // week start + 8: they are
    ['2027-01-11', false],
  ])('R17: an export to %s ends too early: %s', (to, endsTooEarly) => {
    expect(check(range('2026-12-27', to))).toEqual({ ...nothingFound, endsTooEarly });
  });

  it('R17: a quiet week in a good range gives no finding, although the file has nothing near its ends', () => {
    const quiet = [booking('A/1', 3, '2026-12-29', '2026-12-31')];

    expect(check(range('2026-12-27', '2027-01-11'), quiet)).toEqual(nothingFound);
  });

  it('R17: an export from Wed 30 Dec misses every departure from the week start up to and including 30 Dec', () => {
    const all = [
      ...departure(1, '2026-12-28'),
      ...departure(2, '2026-12-29'),
      ...departure(3, '2026-12-30'),
      ...departure(4, '2026-12-31'),
    ];

    expect(planned(scheduleFrom(all, range('2026-12-30', '2027-01-05')).tasks)).toEqual([
      [4, '2026-12-31'],
    ]);
  });

  it('R17: a departure on Mon 28 Dec gets no task from an export from 28 Dec, and is cleaned that day from 27 Dec', () => {
    const all = departure(4, '2026-12-28');

    expect(planned(scheduleFrom(all, range('2026-12-28', '2027-01-05')).tasks)).toEqual([]);
    expect(planned(scheduleFrom(all, needed).tasks)).toEqual([[4, '2026-12-28']]);
  });

  it('R17: a Sunday clean before a Monday 14:00 check-in is carried over from an export to 4 Jan, and done on Sunday to 5 Jan', () => {
    // Mon 4 Jan 10:00 + 270 min = 14:30 > 14:00: it cannot wait until Monday (R5f).
    const all = departure(2, '2027-01-03', '2027-01-04', '14:00');

    const short = scheduleFrom(all, range('2026-12-27', '2027-01-04'));
    const enough = scheduleFrom(all, needed);

    expect([planned(short.tasks), planned(short.carriedOver)]).toEqual([[], [[2, '2027-01-04']]]);
    expect([planned(enough.tasks), planned(enough.carriedOver)]).toEqual([[[2, '2027-01-03']], []]);
  });
});

describe('R17 — does the file contradict the dates?', () => {
  const good = range('2026-12-27', '2027-01-11');

  it('R17: a departure on "from" contradicts it; one the day after does not', () => {
    const on = booking('A/1', 3, '2026-12-24', '2026-12-27');
    const after = booking('B/1', 4, '2026-12-24', '2026-12-28');

    expect(check(good, [on, after])).toEqual({ ...nothingFound, contradictsFrom: on });
    expect(check(good, [after])).toEqual(nothingFound);
  });

  it('R17: an arrival on "to" contradicts it; one the day before does not', () => {
    const on = booking('A/1', 3, '2027-01-11', '2027-01-14');
    const before = booking('B/1', 4, '2027-01-10', '2027-01-14');

    expect(check(good, [on, before])).toEqual({ ...nothingFound, contradictsTo: on });
    expect(check(good, [before])).toEqual(nothingFound);
  });

  it('R17: the earliest departure and the latest arrival are reported, whatever the order of the bookings', () => {
    const earliest = booking('B/1', 3, '2026-11-01', '2026-11-05');
    const latest = booking('B/2', 3, '2027-02-10', '2027-02-14');
    const all = [
      booking('A/1', 4, '2026-12-20', '2026-12-26'),
      earliest,
      booking('C/1', 5, '2026-12-20', '2026-12-25'),
      booking('A/2', 4, '2027-01-12', '2027-01-14'),
      latest,
      booking('C/2', 5, '2027-01-13', '2027-01-14'),
    ];
    const expected = { ...nothingFound, contradictsFrom: earliest, contradictsTo: latest };

    expect(check(good, all)).toEqual(expected);
    expect(check(good, [...all].reverse())).toEqual(expected);
  });

  it('R17: on the same day the lowest ref is reported (plain string order), whatever the order of the bookings', () => {
    const out = (ref: string): Booking => booking(ref, 3, '2026-12-20', '2026-12-26');
    const arriving = (ref: string): Booking => booking(ref, 3, '2027-01-12', '2027-01-14');
    const all = ['X/2', 'X/10', 'X/3'].flatMap((ref) => [out(ref), arriving(`Y${ref}`)]);
    const expected = {
      ...nothingFound,
      contradictsFrom: out('X/10'),
      contradictsTo: arriving('YX/10'),
    };

    expect(check(good, all)).toEqual(expected);
    expect(check(good, [...all].reverse())).toEqual(expected);
  });

  it('R17: the four findings are independent: all of them can be reported together', () => {
    const early = booking('A/1', 3, '2026-12-20', '2026-12-26');
    const late = booking('B/1', 4, '2027-01-08', '2027-01-09');

    expect(check(range('2026-12-29', '2027-01-02'), [early, late])).toEqual({
      needed,
      startsTooLate: true,
      endsTooEarly: true,
      contradictsFrom: early,
      contradictsTo: late,
    });
  });
});

describe('R17 — properties', () => {
  const monday = { start: propertyBase }; // Mon 16 – Sun 22 Nov 2026
  const nextMonday = addDays(monday.start, 7);

  /** The real team size (5–6 regulars, 1–2 reserves), or a short team; each person is off about one day in five. */
  const teamArb = fc
    .oneof(
      fc.tuple(fc.integer({ min: 5, max: 6 }), fc.integer({ min: 1, max: 2 })),
      fc.tuple(fc.integer({ min: 1, max: 2 }), fc.integer({ min: 0, max: 1 })),
    )
    .chain(([regulars, reserves]) => {
      const housekeepers: Housekeeper[] = [
        ...Array.from({ length: regulars }, (_, i) =>
          housekeeper(`H${String(i)}`, { stableFirst: i === 0 }),
        ),
        ...Array.from({ length: reserves }, (_, i) =>
          housekeeper(`R${String(i)}`, { reserve: true }),
        ),
      ];
      const slots = housekeepers.flatMap((h) =>
        daysOf(monday).map((date) => ({ housekeeperId: h.id, date })),
      );
      return fc
        .array(fc.integer({ min: 0, max: 4 }), { minLength: slots.length, maxLength: slots.length })
        .map((dice) => ({
          housekeepers,
          availability: slots.map((slot, i) => ({ ...slot, available: dice[i] !== 0 })),
        }));
    });
  /** Focused on "from": a departure on the week's Monday. */
  const mondayDepartureArb = fc
    .constantFrom(1, 2, 3, 11)
    .map((cottage) => departure(cottage, monday.start));
  /** Focused on "to": out on Sunday, next guest on Monday around the last check-in that can still wait. */
  const mondayArrivalArb = fc
    .record({
      cottage: fc.constantFrom(4, 5, 6, 12, 15),
      checkin: fc.constantFrom('14:29', '14:30', '14:31', '14:59', '15:00', '15:01', '16:00'),
    })
    .map(({ cottage, checkin }): Booking[] => [
      booking(`SUN/${String(cottage)}`, cottage, addDays(monday.start, 3), addDays(nextMonday, -1)),
      {
        ...booking(`MON/${String(cottage)}`, cottage, nextMonday, addDays(nextMonday, 3)),
        checkinTime: localTime(checkin),
      },
    ]);
  const bookingsArb = fc
    .tuple(fc.array(bookingArb(), { maxLength: 30 }), mondayDepartureArb, mondayArrivalArb)
    .map((parts) => parts.flat());

  it('invariant 28 / R17: the bookings listed from week start − 1 to week start + 8 give the same tasks, shortfall and planned days as all bookings', () => {
    fc.assert(
      fc.property(bookingsArb, teamArb, (all, team) => {
        const scheduleOf = (bookings: readonly Booking[]) => {
          const tasks = deriveCleaningTasks(bookings, cottages, monday, config);
          return { tasks, schedule: scheduleWeek({ tasks, ...team, week: monday, config }) };
        };
        const key = (t: CleaningTask): string => `${String(t.cottageNumber)}@${t.departureDate}`;

        const full = scheduleOf(all);
        const listed = scheduleOf(all.filter((b) => isListed(b, rangeNeededFor(monday))));

        expect(listed.tasks.map(key), 'tasks').toEqual(full.tasks.map(key));
        expect(listed.schedule.shortfall, 'shortfall').toEqual(full.schedule.shortfall);

        // Tasks whose next arrival is on or before week start + 7, by the full input.
        const known = new Set(
          full.tasks
            .filter((t) => t.deadline !== undefined && t.deadline.slice(0, 10) <= nextMonday)
            .map(key),
        );
        const plannedDays = ({ tasks, carriedOver }: WeekSchedule): string[] =>
          [...tasks, ...carriedOver]
            .filter((t) => known.has(key(t)))
            .map((t) => `${key(t)} on ${t.plannedDate}`)
            .sort();
        expect(plannedDays(listed.schedule), 'planned days').toEqual(plannedDays(full.schedule));
      }),
    );
  });
});
