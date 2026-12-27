import type { Housekeeper } from '@turnday/domain';

/** A row of the page's schedule: who, and whether they are only called when needed (R10b). */
export interface TeamMember {
  readonly id: string;
  readonly reserve: boolean;
}

/**
 * Everyone who can be planned this week, also without a clean: the assignments name only those who got one. Inactive
 * housekeepers are never planned (R10), so on the page they would look idle.
 */
export function teamOf(housekeepers: readonly Housekeeper[]): TeamMember[] {
  return housekeepers.filter((h) => h.active).map(({ id, reserve }) => ({ id, reserve }));
}
