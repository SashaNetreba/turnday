import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { deriveCleaningTasks, localDate, localTime, scheduleWeek } from '../../src/index.js';
import { booking, seedConfig, seedCottages, turnover } from '../support/bookings.js';
import {
  availableAllWeek,
  housekeeper,
  stableFirstTeamWeekArb,
  teamWeekScenarioArb,
} from '../support/teams.js';

const cottages = seedCottages();
const config = seedConfig();
const week = { start: localDate('2026-11-16') }; // Mon 16 – Sun 22 Nov 2026

describe('R6 — default crew size', () => {
  it('R6: every task gets a crew of 1, stable and premium alike', () => {
    const tasks = deriveCleaningTasks(
      [
        booking('S/1', 3, '2026-11-14', '2026-11-17'), // stable
        booking('P/1', 11, '2026-11-15', '2026-11-18'), // premium
      ],
      cottages,
      week,
      config,
    );

    expect(tasks.map((t) => [t.cottageNumber, t.requiredCrewSize])).toEqual([
      [3, 1],
      [11, 1],
    ]);
  });

  it('R6: an at-risk task still gets a crew of 1 (raising it is left to the later crew rules)', () => {
    const tasks = deriveCleaningTasks(
      [
        { ...booking('P/1', 11, '2026-11-14', '2026-11-17'), checkoutTime: localTime('13:00') },
        booking('P/2', 11, '2026-11-17', '2026-11-20'), // in 16:00 → 180 min < 300
      ],
      cottages,
      week,
      config,
    );

    expect(tasks[0]).toMatchObject({ atRisk: true, requiredCrewSize: 1 });
  });
});

describe('R7 — any housekeeper, any cottage', () => {
  const MON = '2026-11-16';
  const kinds = [
    { kind: 'regular without stableFirst', who: housekeeper('A') },
    { kind: 'stableFirst regular', who: housekeeper('S', { stableFirst: true }) },
    { kind: 'reserve', who: housekeeper('R', { reserve: true }) },
  ];
  const cottageTypes = [
    { type: 'stable', cottage: 3 },
    { type: 'premium', cottage: 11 },
  ];
  const cases = kinds.flatMap((k) => cottageTypes.map((c) => ({ ...k, ...c })));

  // Monday: the cottage turns over with an arrival at 16:00, so the task cannot wait (a reserve may take it, R10b);
  // stable 10:00 + 270 = 14:30, premium 10:00 + 300 = 15:00, both before 16:00.
  it.each(cases)(
    'R7: a lone $kind with one $type task (cottage $cottage) cleans it alone',
    ({ who, cottage }) => {
      const s = scheduleWeek({
        tasks: deriveCleaningTasks(turnover(cottage, MON), cottages, week, config),
        housekeepers: [who],
        availability: availableAllWeek(week, [who.id]),
        week,
        config,
      });

      expect(s.assignments.map((a) => [a.task.cottageNumber, a.housekeeperIds])).toEqual([
        [cottage, [who.id]],
      ]);
      expect(s.shortfall).toEqual([]);
    },
  );
});

describe('R6 / R7 — properties', () => {
  it('invariant 4 / R6 / R7: without R8, every crew is exactly one housekeeper, stable and premium alike', () => {
    fc.assert(
      fc.property(
        fc.oneof(teamWeekScenarioArb, stableFirstTeamWeekArb),
        ({ week, housekeepers, availability, bookings }) => {
          const s = scheduleWeek({
            tasks: deriveCleaningTasks(bookings, cottages, week, config),
            housekeepers,
            availability,
            week,
            config,
          });
          const ctx = (t: { cottageNumber: number; departureDate: string }) =>
            `cottage ${String(t.cottageNumber)} out ${t.departureDate}`;
          // R6: every task's crew size is 1 — staffed, in shortfall or carried over.
          for (const t of [...s.tasks, ...s.shortfall.map((x) => x.task), ...s.carriedOver])
            expect(t.requiredCrewSize, ctx(t)).toBe(1);
          // R7: one housekeeper cleans the cottage alone.
          for (const a of s.assignments) expect(a.housekeeperIds, ctx(a.task)).toHaveLength(1);
        },
      ),
    );
  });
});
