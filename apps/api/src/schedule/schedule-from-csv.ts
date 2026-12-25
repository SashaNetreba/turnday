import {
  deriveCleaningTasks,
  scheduleWeek,
  type PlanningWeek,
  type WeekSchedule,
} from '@turnday/domain';
import { parseGuestList } from '@turnday/rezlynx-csv';

import { availabilityFor, config, cottages, housekeepers } from '../seed.js';

/** The export names a cottage the seed table doesn't have (ADR 0006: rejected, never dropped silently). */
export class UnknownCottageError extends Error {
  override readonly name = 'UnknownCottageError';
}

/**
 * CSV → bookings → cleaning tasks → schedule, with the seed team and config. A RoomID that isn't in the cottage table
 * is rejected: the domain would ignore it (R3), and in this slice nobody would see the warning (TURN-9).
 */
export function scheduleFromCsv(csv: string, week: PlanningWeek): WeekSchedule {
  const { bookings } = parseGuestList(csv, cottages);

  const known = new Set(cottages.map((c) => c.number));
  const unknown = [...new Set(bookings.map((b) => b.cottageNumber))]
    .filter((n) => !known.has(n))
    .sort((a, b) => a - b);
  if (unknown.length > 0) {
    throw new UnknownCottageError(`RoomID(s) not in the cottage table: ${unknown.join(', ')}`);
  }

  const tasks = deriveCleaningTasks(bookings, cottages, week, config);
  return scheduleWeek({ tasks, housekeepers, availability: availabilityFor(week), week, config });
}
