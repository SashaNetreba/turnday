import type { CleaningTask, CottageType, ShortfallReason } from '@turnday/domain';

/**
 * What each shortfall code means; `maxShifts` is the limit of R9a. The type makes a new code in the domain a type error
 * here until it has a sentence.
 */
export const shortfallReasons = (maxShifts: number): Record<ShortfallReason, string> => ({
  NO_STAFF: 'No one is free on any day it could still be cleaned.',
  DEADLINE_PASSED: 'Carried over from last week, too late to finish before the next guests.',
  WEEKLY_LIMIT: `Someone is free, but already has ${String(maxShifts)} shifts this week.`,
});

export const COTTAGE_TYPES: Record<CottageType, string> = { STABLE: 'Stable', PREMIUM: 'Premium' };

// Calendar dates (`2026-11-13`) are formatted in UTC, so the browser's zone can't shift the day.
const formatter = (options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat =>
  new Intl.DateTimeFormat('en-GB', { ...options, timeZone: 'UTC' });
const midnight = (date: string): Date => new Date(`${date}T00:00:00Z`);

const DAY = formatter({ weekday: 'short', day: 'numeric', month: 'short' });
const LONG_DAY = formatter({ weekday: 'long', day: 'numeric', month: 'short' });
const WEEKDAY = formatter({ weekday: 'short' });
const RANGE = formatter({ day: 'numeric', month: 'short', year: 'numeric' });

/** `Fri 13 Nov` */
export const dayLabel = (date: string): string => DAY.format(midnight(date)).replace(',', '');
/** `Friday 13 Nov` */
export const longDayLabel = (date: string): string =>
  LONG_DAY.format(midnight(date)).replace(',', '');
/** `9–15 Nov 2026`, `30 Nov – 6 Dec 2026`. Within a month by hand: browsers differ in the spaces around the dash. */
export const rangeLabel = (first: string, last: string): string =>
  first.slice(0, 7) === last.slice(0, 7)
    ? `${String(midnight(first).getUTCDate())}–${RANGE.format(midnight(last))}`
    : RANGE.formatRange(midnight(first), midnight(last));

/** `2026-11-13T10:00` → `Fri 13 Nov 10:00` */
export const momentLabel = (at: string): string => `${dayLabel(at.slice(0, 10))} ${at.slice(11)}`;

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/** The same as seen from a day: `10:00` that day, `Fri 10:00` less than a week away, else with the date. */
function momentFrom(day: string, at: string): string {
  const date = at.slice(0, 10);
  const time = at.slice(11);
  if (date === day) return time;
  const near = Math.abs(midnight(date).getTime() - midnight(day).getTime()) < WEEK_MS;
  return near ? `${WEEKDAY.format(midnight(date))} ${time}` : momentLabel(at);
}

/** The window, guests out → next guests in, as seen from the day the clean is shown on. */
export const windowLabel = ({ earliestStart, deadline }: CleaningTask, day: string): string =>
  `${momentFrom(day, earliestStart)} → ${deadline === undefined ? 'no arrival known' : momentFrom(day, deadline)}`;
