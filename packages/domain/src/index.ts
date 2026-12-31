// Public entry point of the domain package. Business rules live in docs/domain-model.md.
export {
  isAllowed,
  type AccessRequest,
  type Actor,
  type OfficeAction,
  type Role,
} from './access/is-allowed.js';
export { removesLastAdmin, type Account, type AccountChange } from './access/last-admin.js';
export {
  inviteExpiresAt,
  isUsable,
  resetLinkExpiresAt,
  type SingleUseLink,
} from './access/single-use-link.js';
export type { Availability } from './staff/availability.js';
export type { Booking, BookingStatus } from './tasks/booking.js';
export type { CleaningTask } from './tasks/cleaning-task.js';
export {
  compareImports,
  type ChangedBooking,
  type CompareImportsInput,
  type ImportComparison,
} from './tasks/compare-imports.js';
export type { Cottage, CottageType } from './tasks/cottage.js';
export { deriveCleaningTasks } from './tasks/derive-cleaning-tasks.js';
export {
  checkExportRange,
  isListed,
  rangeNeededFor,
  type CheckExportRangeInput,
  type ExportRange,
  type ExportRangeCheck,
} from './tasks/export-range.js';
export { deriveHeadcount, type DeriveHeadcountInput } from './plan/derive-headcount.js';
export type { Housekeeper } from './staff/housekeeper.js';
export { addDays, localDate, type LocalDate } from './time/local-date.js';
export { atTime, minutesBetween, type LocalDateTime } from './time/local-date-time.js';
export { localTime, type LocalTime } from './time/local-time.js';
export {
  planWeek,
  type DayLoad,
  type Headcount,
  type PlanWeekInput,
  type Shortfall,
  type ShortfallReason,
  type WeekPlan,
} from './plan/plan-week.js';
export {
  DAYS_IN_PLANNING_WEEK,
  contains,
  daysOf,
  lastDayOf,
  type PlanningWeek,
} from './time/planning-week.js';
export { MAX_SHIFTS } from './assign/even-distribution.js';
export {
  scheduleWeek,
  type Assignment,
  type ScheduleWeekInput,
  type WeekSchedule,
} from './assign/schedule-week.js';
export type { SchedulingConfig } from './tasks/scheduling-config.js';
export type { TimeOverride, TimeOverrideKind } from './tasks/time-override.js';
export type { WeekendAlternative } from './assign/weekend-alternative.js';
