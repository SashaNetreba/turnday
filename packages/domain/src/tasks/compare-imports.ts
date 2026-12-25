import type { Booking } from './booking.js';
import type { LocalDate } from '../time/local-date.js';

/** The dates both imports cover, both days included. An input: the export does not state its range (R16). */
export interface ImportPeriod {
  readonly from: LocalDate;
  readonly to: LocalDate;
}

export interface CompareImportsInput {
  readonly previous: readonly Booking[];
  readonly current: readonly Booking[];
  readonly period: ImportPeriod;
}

/** A booking in both imports with other dates, another cottage, or both. */
export interface ChangedBooking {
  readonly before: Booking;
  readonly after: Booking;
  readonly datesChanged: boolean;
  readonly cottageChanged: boolean;
}

/** Every list is ordered by externalRef. */
export interface ImportComparison {
  /** As in the current import. */
  readonly unchanged: readonly Booking[];
  readonly changed: readonly ChangedBooking[];
  readonly added: readonly Booking[];
  readonly cancelled: readonly Booking[];
  /** Missing from the current import, but the stay is not fully inside the period, so not known to be cancelled. */
  readonly notCovered: readonly Booking[];
}

/**
 * R16: what a new import changes. The full externalRef identifies a booking across imports (ADR 0007).
 * Overrides (R5a) are neither taken nor returned: they stay with their bookingRef, also when the booking is cancelled.
 */
export function compareImports({
  previous,
  current,
  period,
}: CompareImportsInput): ImportComparison {
  rejectInvalid(previous, current, period);
  const before = activeByRef(previous);
  const after = activeByRef(current);

  const kept = [...after.values()].flatMap((now): ChangedBooking[] => {
    const was = before.get(now.externalRef);
    return was === undefined ? [] : [compareBooking(was, now)];
  });
  const isChanged = (c: ChangedBooking): boolean => c.datesChanged || c.cottageChanged;
  const missing = [...before.values()].filter((b) => !after.has(b.externalRef));

  return {
    unchanged: kept.filter((c) => !isChanged(c)).map((c) => c.after),
    changed: kept.filter(isChanged),
    added: [...after.values()].filter((b) => !before.has(b.externalRef)),
    cancelled: missing.filter((b) => isInside(b, period)),
    notCovered: missing.filter((b) => !isInside(b, period)),
  };
}

/** Status and check-out / check-in times are not compared: the export has none. */
const compareBooking = (before: Booking, after: Booking): ChangedBooking => ({
  before,
  after,
  datesChanged:
    before.arrivalDate !== after.arrivalDate || before.departureDate !== after.departureDate,
  cottageChanged: before.cottageNumber !== after.cottageNumber,
});

/** The whole stay, so the export must list it whether it filters by arrival, departure or nights in house. */
const isInside = (b: Booking, period: ImportPeriod): boolean =>
  b.arrivalDate >= period.from && b.departureDate <= period.to;

/** By ref, in plain string order. A CANCELLED booking counts as absent (as in R1). */
const activeByRef = (bookings: readonly Booking[]): ReadonlyMap<string, Booking> =>
  new Map(
    bookings
      .filter((b) => b.status !== 'CANCELLED')
      .sort((a, b) => (a.externalRef < b.externalRef ? -1 : 1))
      .map((b) => [b.externalRef, b]),
  );

function rejectInvalid(
  previous: readonly Booking[],
  current: readonly Booking[],
  period: ImportPeriod,
): void {
  const problems = [
    ...duplicateRefs(previous).map((ref) => `previous: ${ref} (twice)`),
    ...duplicateRefs(current).map((ref) => `current: ${ref} (twice)`),
    ...(period.to < period.from
      ? [`period ${period.from} – ${period.to} ends before it starts`]
      : []),
  ];
  if (problems.length > 0) throw new Error(`Invalid imports: ${problems.join('; ')}`);
}

function duplicateRefs(bookings: readonly Booking[]): string[] {
  const refs = bookings.map((b) => b.externalRef);
  return [...new Set(refs.filter((ref, i) => refs.indexOf(ref) !== i))];
}
