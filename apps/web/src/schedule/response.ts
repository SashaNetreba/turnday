import type { WeekSchedule } from '@turnday/domain';

/** What `POST /api/schedule` returns: the schedule, the team, and what the manager should know about the import. */
export type ScheduleResponse = WeekSchedule & {
  readonly team: readonly TeamMember[];
  /** R9a: the most shifts one person may have in the week. */
  readonly maxShifts: number;
  readonly importWarnings: readonly ImportWarning[];
};

export interface TeamMember {
  readonly id: string;
  readonly reserve: boolean;
}

/** The part of an import warning this page shows. */
export interface ImportWarning {
  readonly level: 'WARNING' | 'NOTE';
  readonly message: string;
  /** Only on a warning about a booking without a cottage (R29). */
  readonly booking?: BookingWithoutCottage;
}

export interface BookingWithoutCottage {
  readonly externalRef: string;
  readonly arrivalDate: string;
  readonly departureDate: string;
  readonly roomType: string;
}
