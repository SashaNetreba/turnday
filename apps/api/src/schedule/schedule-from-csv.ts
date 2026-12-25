import {
  deriveCleaningTasks,
  scheduleWeek,
  type PlanningWeek,
  type WeekSchedule,
} from '@turnday/domain';
import { parseGuestList, type ImportWarning } from '@turnday/rezlynx-csv';

import { availabilityFor, config, cottages, housekeepers } from '../seed.js';

/** The schedule and what the manager should know about the import (docs/domain-model.md §8). */
export interface ScheduleResponse extends WeekSchedule {
  readonly importWarnings: readonly ImportWarning[];
}

/**
 * CSV → bookings → cleaning tasks → schedule, with the seed team and config. A booking whose RoomID isn't in the cottage
 * table gets no task (R3); the import warning names it, so it is never dropped unseen.
 */
export function scheduleFromCsv(csv: string, week: PlanningWeek): ScheduleResponse {
  const { bookings, warnings } = parseGuestList(csv, cottages);
  const tasks = deriveCleaningTasks(bookings, cottages, week, config);
  return {
    ...scheduleWeek({ tasks, housekeepers, availability: availabilityFor(week), week, config }),
    importWarnings: warnings,
  };
}
