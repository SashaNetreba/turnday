import {
  MAX_SHIFTS,
  deriveCleaningTasks,
  scheduleWeek,
  type ExportRange,
  type PlanningWeek,
  type WeekSchedule,
} from '@turnday/domain';
import { parseGuestList, type ImportWarning } from '@turnday/rezlynx-csv';

import { availabilityFor, config, cottages, housekeepers } from '../seed.js';
import { exportRangeWarnings, type ExportRangeWarning } from './export-range-warnings.js';
import { teamOf, type TeamMember } from './team.js';

/** The schedule, the team it is for, and what the manager should know about the import (docs/domain-model.md §8, R17). */
export interface ScheduleResponse extends WeekSchedule {
  readonly team: readonly TeamMember[];
  /** R9a: the most shifts one person may have in the week. Sent because the page may import only types from the domain. */
  readonly maxShifts: number;
  /** About the export's dates first (a whole day may be missing), then about the file. */
  readonly importWarnings: readonly (ExportRangeWarning | ImportWarning)[];
}

/**
 * CSV → bookings → cleaning tasks → schedule, with the seed team and config. A booking whose RoomID isn't in the cottage
 * table gets no task (R3); the import warning names it, so it is never dropped unseen. `range` only adds warnings (R17).
 * A booking without a cottage is in the warnings only (R29): its dates count for `range`, and it is never planned.
 */
export function scheduleFromCsv(
  csv: string,
  week: PlanningWeek,
  range: ExportRange,
): ScheduleResponse {
  const { bookings, warnings } = parseGuestList(csv, cottages);
  const withoutCottage = warnings.flatMap((w) => (w.code === 'NO_COTTAGE' ? [w.booking] : []));
  const exported = [...bookings, ...withoutCottage];
  const tasks = deriveCleaningTasks(bookings, cottages, week, config);
  return {
    ...scheduleWeek({ tasks, housekeepers, availability: availabilityFor(week), week, config }),
    team: teamOf(housekeepers),
    maxShifts: MAX_SHIFTS,
    importWarnings: [...exportRangeWarnings({ bookings: exported, range, week }), ...warnings],
  };
}
