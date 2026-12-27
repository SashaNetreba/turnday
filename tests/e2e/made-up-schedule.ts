import type { Page } from '@playwright/test';
import type {
  Assignment,
  CleaningTask,
  LocalDate,
  LocalDateTime,
  Shortfall,
  ShortfallReason,
  WeekSchedule,
} from '@turnday/domain';

import { sample, showSchedule } from './show-schedule.js';

// A response with every kind of cell the page can show. The real API can't return them all yet: without time overrides
// nothing is tight or at risk (TURN-10), and it plans no carried-over cleans from the week before, so no DEADLINE_PASSED.

const date = (value: string): LocalDate => value as LocalDate;
const at = (value: string): LocalDateTime => value as LocalDateTime;

/** A clean of a stable cottage on `day`, out at 10:00 that day; `changes` says what is different. */
const clean = (
  cottageNumber: number,
  day: string,
  changes: Partial<CleaningTask> = {},
): CleaningTask => ({
  bookingRef: `MADEUP${String(cottageNumber)}/1`,
  cottageNumber,
  cottageType: 'STABLE',
  kind: 'DEPARTURE',
  departureDate: date(day),
  plannedDate: date(day),
  deferred: false,
  estimatedMinutes: 270,
  requiredCrewSize: 1,
  earliestStart: at(`${day}T10:00`),
  tight: false,
  atRisk: false,
  ...changes,
});

const assigned = (id: string, task: CleaningTask): Assignment => ({
  task,
  housekeeperIds: [id],
  needsReserveCall: id.startsWith('R'),
});

/** One for every reason the domain has: the type makes a new reason a type error here (`pnpm typecheck`). */
export const shortfallByReason: Record<ShortfallReason, Shortfall> = {
  // Out on Tuesday, could still have been cleaned until Thursday.
  NO_STAFF: {
    reason: 'NO_STAFF',
    lastPossibleDate: date('2026-12-10'),
    task: clean(7, '2026-12-08', { deadline: at('2026-12-11T12:00'), tight: true, atRisk: true }),
  },
  // Out on Saturday of the week before, planned for this Monday.
  DEADLINE_PASSED: {
    reason: 'DEADLINE_PASSED',
    task: clean(9, '2026-12-05', {
      plannedDate: date('2026-12-07'),
      deferred: true,
      deadline: at('2026-12-07T12:00'),
    }),
  },
  WEEKLY_LIMIT: {
    reason: 'WEEKLY_LIMIT',
    task: clean(12, '2026-12-13', { cottageType: 'PREMIUM', deadline: at('2026-12-13T16:00') }),
  },
};

const nextMonday = { plannedDate: date('2026-12-14'), deferred: true };

/** Week Mon 7 – Sun 13 Dec 2026. The reserve comes first in the team, so that the page has to move it last. */
const madeUpSchedule: WeekSchedule & {
  readonly team: readonly { readonly id: string; readonly reserve: boolean }[];
  readonly maxShifts: number;
  readonly importWarnings: readonly [];
} = {
  // Not the real limit (R9a), so that a number written into the page would show.
  maxShifts: 5,
  team: [
    { id: 'R0', reserve: true },
    ...['H0', 'H1', 'H2', 'H3', 'H4'].map((id) => ({ id, reserve: false })),
  ],
  importWarnings: [],
  tasks: [],
  days: ['07', '08', '09', '10', '11', '12', '13'].map((day) => ({
    date: date(`2026-12-${day}`),
    needed: 0,
    regular: 5,
    reserve: 1,
    reserveCalls: 0,
  })),
  assignments: [
    assigned('H0', clean(1, '2026-12-07', { deadline: at('2026-12-07T14:30'), tight: true })),
    assigned(
      'H1',
      clean(11, '2026-12-08', {
        cottageType: 'PREMIUM',
        earliestStart: at('2026-12-08T12:00'),
        deadline: at('2026-12-08T15:00'),
        tight: true,
        atRisk: true,
      }),
    ),
    assigned(
      'H2',
      clean(2, '2026-12-07', {
        plannedDate: date('2026-12-09'),
        deferred: true,
        deadline: at('2026-12-09T16:00'),
      }),
    ),
    assigned('H3', clean(4, '2026-12-09', { deadline: at('2026-12-11T16:00') })),
    assigned('H4', clean(5, '2026-12-09', { deadline: at('2026-12-16T16:00') })),
    assigned('R0', clean(6, '2026-12-10', { deadline: at('2026-12-10T16:00') })),
  ],
  shortfall: Object.values(shortfallByReason),
  carriedOver: [
    clean(8, '2026-12-12', { ...nextMonday, deadline: at('2026-12-15T16:00') }),
    // Already carried into this week, and still waiting.
    clean(10, '2026-12-04', nextMonday),
  ],
};

/** The manager's usual steps, but the API's answer is the made-up week. */
export async function showMadeUpSchedule(page: Page): Promise<void> {
  await page.route('**/api/schedule', (route) => route.fulfill({ json: madeUpSchedule }));
  await showSchedule(page, '2026-12-07', sample);
}
