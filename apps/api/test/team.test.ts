import type { Housekeeper } from '@turnday/domain';
import { expect, it } from 'vitest';

import { teamOf } from '../src/schedule/team.js';

const person = (id: string, changes: Partial<Housekeeper> = {}): Housekeeper => ({
  id,
  displayName: `Name of ${id}`,
  stableFirst: false,
  reserve: false,
  active: true,
  ...changes,
});

// Not in the API tests: everyone in the seed is active.
it('the team leaves out inactive housekeepers, regular or reserve, and keeps the order', () => {
  const team = teamOf([
    person('H2'),
    person('H1', { active: false }),
    person('R1', { reserve: true, active: false }),
    person('R0', { reserve: true }),
    person('H0'),
  ]);

  expect(team).toEqual([
    { id: 'H2', reserve: false },
    { id: 'R0', reserve: true },
    { id: 'H0', reserve: false },
  ]);
});
