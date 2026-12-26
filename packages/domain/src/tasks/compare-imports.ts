import type { Booking } from './booking.js';
import { isListed, type ExportRange } from './export-range.js';

export interface CompareImportsInput {
  readonly previous: readonly Booking[];
  readonly current: readonly Booking[];
  /** The dates the current export was made with (R17); the previous export's dates don't matter. */
  readonly range: ExportRange;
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
  /** Missing from the current import, although its range lists the stay: cancelled, or moved out of the range. */
  readonly cancelled: readonly Booking[];
  /** Missing from the current import, whose range does not list the stay, so not known to be cancelled. */
  readonly notCovered: readonly Booking[];
}

/**
 * R16: what a new import changes. The full externalRef identifies a booking across imports (ADR 0007).
 * Overrides (R5a) are neither taken nor returned: they stay with their bookingRef, also when the booking is cancelled.
 */
export function compareImports({
  previous,
  current,
  range,
}: CompareImportsInput): ImportComparison {
  rejectInvalid(previous, current, range);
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
    cancelled: missing.filter((b) => isListed(b, range)),
    notCovered: missing.filter((b) => !isListed(b, range)),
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
  range: ExportRange,
): void {
  const problems = [
    ...duplicateRefs(previous).map((ref) => `previous: ${ref} (twice)`),
    ...duplicateRefs(current).map((ref) => `current: ${ref} (twice)`),
    ...(range.to <= range.from ? [`range ${range.from} – ${range.to} has no night`] : []),
  ];
  if (problems.length > 0) throw new Error(`Invalid imports: ${problems.join('; ')}`);
}

function duplicateRefs(bookings: readonly Booking[]): string[] {
  const refs = bookings.map((b) => b.externalRef);
  return [...new Set(refs.filter((ref, i) => refs.indexOf(ref) !== i))];
}
