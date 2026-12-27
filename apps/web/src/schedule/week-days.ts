import type { Assignment, CleaningTask, Shortfall, WeekSchedule } from '@turnday/domain';

/** One column of the grid: what the schedule says about that day's cleans. */
export interface WeekDay {
  readonly date: string;
  readonly covered: readonly Assignment[];
  readonly notCovered: readonly Shortfall[];
  readonly carriedOver: readonly CleaningTask[];
}

/**
 * The day a shortfall is shown on: the last day it could still have been cleaned. Without one (WEEKLY_LIMIT,
 * DEADLINE_PASSED) it is the day it was planned for, which is always in this week.
 */
export const shortfallDay = ({ lastPossibleDate, task }: Shortfall): string =>
  lastPossibleDate ?? task.plannedDate;

/** Sorts the response into days. Every clean lands on exactly one day; nothing is decided here (ADR 0001). */
export function weekDays({ days, assignments, shortfall, carriedOver }: WeekSchedule): WeekDay[] {
  const dates = days.map((d): string => d.date);
  /** Its departure day; the first day for a clean that was already carried into this week. */
  const carriedDay = (task: CleaningTask): string | undefined =>
    dates.includes(task.departureDate) ? task.departureDate : dates[0];
  return dates.map((date) => ({
    date,
    covered: assignments.filter((a) => a.task.plannedDate === date),
    notCovered: shortfall.filter((s) => shortfallDay(s) === date),
    carriedOver: carriedOver.filter((t) => carriedDay(t) === date),
  }));
}
