import {
  deriveCleaningTasks,
  scheduleWeek,
  type ExportRange,
  type PlanningWeek,
  type WeekSchedule,
} from '@turnday/domain';
import { parseGuestList, type ImportWarning } from '@turnday/rezlynx-csv';

import { availabilityFor, config, cottages, housekeepers } from '../seed.js';
import { exportRangeWarnings, type ExportRangeWarning } from './export-range-warnings.js';

/** The schedule and what the manager should know about the import (docs/domain-model.md §8, R17). */
export interface ScheduleResponse extends WeekSchedule {
  /** About the export's dates first (a whole day may be missing), then about the file. */
  readonly importWarnings: readonly (ExportRangeWarning | ImportWarning)[];
}

/**
 * CSV → bookings → cleaning tasks → schedule, with the seed team and config. A booking whose RoomID isn't in the cottage
 * table gets no task (R3); the import warning names it, so it is never dropped unseen. `range` only adds warnings (R17).
 */
export function scheduleFromCsv(
  csv: string,
  week: PlanningWeek,
  range: ExportRange,
): ScheduleResponse {
  const { bookings, warnings } = parseGuestList(csv, cottages);
  const tasks = deriveCleaningTasks(bookings, cottages, week, config);
  return {
    ...scheduleWeek({ tasks, housekeepers, availability: availabilityFor(week), week, config }),
    importWarnings: [...exportRangeWarnings({ bookings, range, week }), ...warnings],
  };
}
