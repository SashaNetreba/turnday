import {
  daysOf,
  localTime,
  type Availability,
  type Cottage,
  type Housekeeper,
  type PlanningWeek,
  type SchedulingConfig,
} from '@turnday/domain';

// Fixed reference data for the walking skeleton (ADR 0006) — replaced by the database in TURN-10.
// Values from docs/domain-model.md §3. Housekeeper names are fictional (CLAUDE.md privacy).

/** 1–10 STABLE, 11/12/15 PREMIUM, 14 staff accommodation (not schedulable), 13 does not exist. */
export const cottages: readonly Cottage[] = [
  ...[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((number): Cottage => ({
    number,
    type: 'STABLE',
    schedulable: true,
  })),
  ...[11, 12, 15].map((number): Cottage => ({ number, type: 'PREMIUM', schedulable: true })),
  { number: 14, type: 'STABLE', schedulable: false, note: 'staff accommodation' },
];

export const config: SchedulingConfig = {
  estimatedMinutes: { STABLE: 270, PREMIUM: 300 },
  defaultCheckoutTime: localTime('10:00'),
  defaultCheckinTime: localTime('16:00'),
  workdayStart: localTime('10:00'),
};

/** Like the real team: 5 regulars, one of them stable-first (R7a), and 1 reserve (R10b). */
export const housekeepers: readonly Housekeeper[] = [
  ...['H0', 'H1', 'H2', 'H3'].map((id): Housekeeper => ({
    id,
    displayName: id,
    stableFirst: false,
    reserve: false,
    active: true,
  })),
  { id: 'H4', displayName: 'H4', stableFirst: true, reserve: false, active: true },
  { id: 'R0', displayName: 'R0', stableFirst: false, reserve: true, active: true },
];

/** R10: everyone available on every day of the week (no days off entered yet). */
export function availabilityFor(week: PlanningWeek): Availability[] {
  return housekeepers.flatMap((h) =>
    daysOf(week).map((date): Availability => ({ housekeeperId: h.id, date, available: true })),
  );
}
