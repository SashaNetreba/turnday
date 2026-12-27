import type { Booking } from './booking.js';
import { addDays, type LocalDate } from '../time/local-date.js';
import { DAYS_IN_PLANNING_WEEK, type PlanningWeek } from '../time/planning-week.js';

/**
 * The two dates an export was made with (R17): the nights from `from` up to, not including, `to`. An input: the export
 * does not state them.
 */
export interface ExportRange {
  readonly from: LocalDate;
  readonly to: LocalDate;
}

/** All that R17 needs of a booking: one without a cottage (R29) counts too. */
type Stay = Pick<Booking, 'externalRef' | 'arrivalDate' | 'departureDate'>;

export interface CheckExportRangeInput {
  readonly bookings: readonly Stay[];
  readonly range: ExportRange;
  readonly week: PlanningWeek;
}

/** What R17 finds. The findings are independent; none of them changes the schedule. */
export interface ExportRangeCheck {
  /** The tightest range that is enough for the week. */
  readonly needed: ExportRange;
  /** Departures from the week's start up to and including `from` are not listed: their cleanings are missing. */
  readonly startsTooLate: boolean;
  /** Not every next arrival up to the first day after the week is listed: a clean may be planned too late. */
  readonly endsTooEarly: boolean;
  /** The earliest departure on or before `from`: an export with this `from` can't list it. */
  readonly contradictsFrom?: Stay;
  /** The latest arrival on or after `to`: an export with this `to` can't list it. */
  readonly contradictsTo?: Stay;
}

/** R17: an export lists a booking with at least one night in its range (docs/domain-model.md §8). */
export const isListed = (b: Stay, range: ExportRange): boolean =>
  arrivesBeforeEnd(b, range) && departsAfterStart(b, range);

const arrivesBeforeEnd = (b: Stay, { to }: ExportRange): boolean => b.arrivalDate < to;
const departsAfterStart = (b: Stay, { from }: ExportRange): boolean => b.departureDate > from;

/**
 * R17: lists every departure in the week, and every next arrival up to the first day after it — the latest day the
 * week's planning can move a clean to (R5f, R5g). For weeks starting on Monday (invariant 28).
 */
export const rangeNeededFor = (week: PlanningWeek): ExportRange => ({
  from: addDays(week.start, -1),
  to: addDays(week.start, DAYS_IN_PLANNING_WEEK + 1),
});

/** R17: is the export's range enough for the week, and does the file contradict it? */
export function checkExportRange({
  bookings,
  range,
  week,
}: CheckExportRangeInput): ExportRangeCheck {
  const needed = rangeNeededFor(week);
  const contradictsFrom = first(
    bookings.filter((b) => !departsAfterStart(b, range)),
    (a, b) => a.departureDate < b.departureDate,
  );
  const contradictsTo = first(
    bookings.filter((b) => !arrivesBeforeEnd(b, range)),
    (a, b) => a.arrivalDate > b.arrivalDate,
  );
  return {
    needed,
    startsTooLate: range.from > needed.from,
    endsTooEarly: range.to < needed.to,
    ...(contradictsFrom === undefined ? {} : { contradictsFrom }),
    ...(contradictsTo === undefined ? {} : { contradictsTo }),
  };
}

/** The booking that comes before all others; ties by lowest externalRef, so the input order never matters. */
function first(bookings: readonly Stay[], before: (a: Stay, b: Stay) => boolean): Stay | undefined {
  return [...bookings].sort((a, b) => {
    if (before(a, b)) return -1;
    if (before(b, a)) return 1;
    return a.externalRef < b.externalRef ? -1 : 1;
  })[0];
}
