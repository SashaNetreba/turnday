import 'reflect-metadata';

import { readFileSync } from 'node:fs';
import type { Server } from 'node:http';

import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { addDays, type LocalDate, type WeekSchedule } from '@turnday/domain';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/configure-app.js';

const fixture = (name: string): string =>
  readFileSync(new URL(`../../../tests/fixtures/${name}.sample.csv`, import.meta.url), 'utf8');
const sample = fixture('rezlynx-guest-list');
const warningsSample = fixture('rezlynx-guest-list-warnings');
/** Week Mon 7 – Sun 13 Dec 2026: nobody leaves on Monday, and the last arrival is on Fri 11. */
const quietWeekend = fixture('rezlynx-guest-list-quiet-weekend');

/** What the page receives. */
type ScheduleResponse = WeekSchedule & {
  readonly importWarnings: readonly {
    readonly level: string;
    readonly code: string;
    readonly message: string;
  }[];
  readonly team: readonly { readonly id: string; readonly reserve: boolean }[];
  readonly maxShifts: number;
};

let app: INestApplication<Server>;

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  app = moduleRef.createNestApplication<INestApplication<Server>>();
  configureApp(app);
  await app.init();
});

afterAll(async () => {
  await app.close();
});

/** `days` after the week start (or after Mon 9 Nov 2026 when a test sends none). */
const dayOf = (weekStart: string | undefined, days: number): string =>
  addDays((weekStart ?? '2026-11-09') as LocalDate, days);

/**
 * POST /api/schedule with a CSV upload, a week start and the export's two dates, as the web page sends it. By default the
 * export follows the README recipe: from the Sunday before the week, two weeks long. `null` leaves a date out.
 */
const schedule = (
  csv: string | Buffer | undefined,
  weekStart?: string,
  {
    field = 'file',
    filename = 'guest-list.csv',
    from = dayOf(weekStart, -1),
    to = dayOf(weekStart, 14),
  }: { field?: string; filename?: string; from?: string | null; to?: string | null } = {},
): request.Test => {
  let req = request(app.getHttpServer()).post('/api/schedule');
  if (csv !== undefined) req = req.attach(field, Buffer.from(csv), filename);
  if (weekStart !== undefined) req = req.field('weekStart', weekStart);
  if (from !== null) req = req.field('exportFrom', from);
  if (to !== null) req = req.field('exportTo', to);
  return req;
};

/** The `message` of a Nest error response. */
const messageOf = (res: request.Response): string => (res.body as { message: string }).message;

describe('POST /api/schedule — CSV upload + week start → schedule (ADR 0006)', () => {
  it('schedules the sample week Mon 9 – Sun 15 Nov 2026 with the seed team of 5 regulars and 1 reserve', async () => {
    const res = await schedule(sample, '2026-11-09');

    expect(res.status).toBe(200);
    const body = res.body as ScheduleResponse;
    expect(body.importWarnings).toEqual([]);
    // Fri 13: cottage 5 has a same-day arrival, so it cannot wait (R5c); one regular place, everyone on 0 shifts → H0 by
    // lowest id (R11). Sun 15: the 9 departures can all wait until Monday (R5f) and Sunday is the week's last day, so
    // they are carried over to Mon 16 (R5g), not shortfall.
    expect(
      body.assignments.map((a) => ({
        date: a.task.plannedDate,
        cottage: a.task.cottageNumber,
        crew: a.housekeeperIds,
        reserve: a.needsReserveCall,
      })),
    ).toEqual([{ date: '2026-11-13', cottage: 5, crew: ['H0'], reserve: false }]);
    expect(body.carriedOver.map((t) => [t.cottageNumber, t.plannedDate])).toEqual(
      [1, 4, 5, 6, 7, 8, 9, 11, 15].map((c) => [c, '2026-11-16']),
    );
    expect(body.shortfall).toEqual([]);
  });

  it('returns the whole team, also those without a clean, and says who is a reserve', async () => {
    const res = await schedule(fixture('rezlynx-guest-list-no-cottage'), '2026-12-07');

    expect(res.status).toBe(200);
    const body = res.body as ScheduleResponse;
    // One clean this week, for H0. The page still needs a row for everyone else. Only what it shows: id and reserve.
    expect(body.assignments.flatMap((a) => a.housekeeperIds)).toEqual(['H0']);
    expect(body.team).toEqual([
      { id: 'H0', reserve: false },
      { id: 'H1', reserve: false },
      { id: 'H2', reserve: false },
      { id: 'H3', reserve: false },
      { id: 'H4', reserve: false },
      { id: 'R0', reserve: true },
    ]);
  });

  it('returns the most shifts one person may have in the week: 6', async () => {
    const res = await schedule(sample, '2026-11-09');

    expect(res.status).toBe(200);
    // R9a
    expect((res.body as ScheduleResponse).maxShifts).toBe(6);
  });

  it('warns about a RoomID that is not in the cottage table and schedules the rest', async () => {
    // TEST0003/3 (line 13) moved from cottage 15 to 13: a warning, not a 400 (domain-model §8). The other tasks are those
    // of the first test, without 15.
    const withCottage13 = sample.replace('"15","PREMIUM_4"', '"13","PREMIUM_4"');

    const res = await schedule(withCottage13, '2026-11-09');

    expect(res.status).toBe(200);
    const body = res.body as ScheduleResponse;
    expect(body.importWarnings).toEqual([
      {
        level: 'WARNING',
        code: 'UNKNOWN_COTTAGE',
        message:
          'line 13: TEST0003/3 is in RoomID 13, which is not in the cottage table, so it gets no cleaning task',
      },
    ]);
    expect(body.assignments.map((a) => a.task.cottageNumber)).toEqual([5]);
    expect(body.carriedOver.map((t) => t.cottageNumber)).toEqual([1, 4, 5, 6, 7, 8, 9, 11]);
    expect(body.shortfall).toEqual([]);
  });

  it('answers 200 when bookings have no cottage: a warning for each, and none of them in the schedule', async () => {
    const res = await schedule(fixture('rezlynx-guest-list-no-cottage'), '2026-12-07');

    expect(res.status).toBe(200);
    const body = res.body as ScheduleResponse;
    expect(body.importWarnings).toMatchObject([
      {
        level: 'WARNING',
        code: 'NO_COTTAGE',
        booking: {
          externalRef: 'TEST0502/1',
          arrivalDate: '2026-12-08',
          departureDate: '2026-12-11',
          roomType: 'STABLE',
        },
      },
      {
        level: 'WARNING',
        code: 'NO_COTTAGE',
        booking: {
          externalRef: 'TEST0503/1',
          arrivalDate: '2026-12-09',
          departureDate: '2026-12-12',
          roomType: 'PREMIUM_4',
        },
      },
      { level: 'WARNING', code: 'UNKNOWN_COTTAGE' },
    ]);
    // Cottage 3 out on Thu 10, five regulars free: cleaned that day by the lowest id (R11). 13 gets no task (R3).
    expect(
      body.assignments.map((a) => [a.task.plannedDate, a.task.bookingRef, a.housekeeperIds]),
    ).toEqual([['2026-12-10', 'TEST0501/1', ['H0']]]);
    expect([body.carriedOver, body.shortfall]).toEqual([[], []]);
  });

  it('returns warnings and notes together with the schedule', async () => {
    const res = await schedule(warningsSample, '2026-12-07');

    expect(res.status).toBe(200);
    const body = res.body as ScheduleResponse;
    expect(body.importWarnings.map((w) => [w.level, w.code])).toEqual([
      ['WARNING', 'UNKNOWN_COTTAGE'],
      ['WARNING', 'ROOM_TYPE_MISMATCH'],
      ['NOTE', 'UNKNOWN_ROOM_TYPE'],
    ]);
    // One departure on each of Mon–Thu, five regulars free: cleaned the same day, each by the next lowest id with no
    // shift yet (R11). Cottage 5 out on Sat 12 can wait until Monday (R5f): carried over. 13 and 14 get no task (R3).
    expect(
      body.assignments.map((a) => [
        a.task.plannedDate,
        a.task.cottageNumber,
        a.housekeeperIds.join(),
      ]),
    ).toEqual([
      ['2026-12-07', 12, 'H0'],
      ['2026-12-08', 3, 'H1'],
      ['2026-12-09', 5, 'H2'],
      ['2026-12-10', 12, 'H3'],
    ]);
    expect(body.carriedOver.map((t) => [t.cottageNumber, t.plannedDate])).toEqual([
      [5, '2026-12-14'],
    ]);
  });

  describe('the export range (R17)', () => {
    const week = '2026-12-07';
    const responseFor = async (
      csv: string,
      range: { from?: string; to?: string } = {},
    ): Promise<ScheduleResponse> => {
      const res = await schedule(csv, week, range);
      expect(res.status).toBe(200);
      return res.body as ScheduleResponse;
    };
    const planned = (body: ScheduleResponse): [string, number][] =>
      body.assignments.map((a) => [a.task.plannedDate, a.task.cottageNumber]);
    /** The quiet weekend plus one booking, made from its first row. Dates as in the export: dd/MM/yyyy. */
    const withBooking = (ref: string, cottage: number, arrival: string, out: string): string => {
      const [, row = ''] = quietWeekend.split('\n');
      const added = row
        .replace('TEST0401/1', ref)
        .replace(
          '"05/12/2026 00:00:00","11/12/2026 00:00:00","2"',
          `"${arrival} 00:00:00","${out} 00:00:00","${String(cottage)}"`,
        );
      return `${quietWeekend}${added}\n`;
    };

    it('warns that an export from Mon 7 Dec starts too late, and not from Sun 6 Dec', async () => {
      const late = await responseFor(quietWeekend, { from: '2026-12-07' });
      const good = await responseFor(quietWeekend, { from: '2026-12-06' });

      expect(late.importWarnings).toEqual([
        {
          level: 'WARNING',
          code: 'EXPORT_STARTS_TOO_LATE',
          message:
            'The export starts on 07/12/2026, so guests leaving on 07/12/2026 are not in it and their cleanings are ' +
            'missing: export again from 06/12/2026 or earlier',
        },
      ]);
      expect(good.importWarnings).toEqual([]);
    });

    it('names every day whose departures are missing when the export starts later in the week', async () => {
      const body = await responseFor(quietWeekend, { from: '2026-12-09' });

      expect(body.importWarnings.map((w) => w.message)).toEqual([
        'The export starts on 09/12/2026, so guests leaving from 07/12/2026 to 09/12/2026 are not in it and their ' +
          'cleanings are missing: export again from 06/12/2026 or earlier',
      ]);
    });

    it('warns that an export to Mon 14 Dec ends too early, and not to Tue 15 Dec', async () => {
      const early = await responseFor(quietWeekend, { to: '2026-12-14' });
      const good = await responseFor(quietWeekend, { to: '2026-12-15' });

      expect(early.importWarnings).toEqual([
        {
          level: 'WARNING',
          code: 'EXPORT_ENDS_TOO_EARLY',
          message:
            'The export ends on 14/12/2026, so arrivals from 14/12/2026 on are not in it and cleanings may be planned ' +
            'too late: export again to 15/12/2026 or later',
        },
      ]);
      expect(good.importWarnings).toEqual([]);
    });

    it('does not warn in a quiet week when the export is long enough, and the schedule is the same with or without a warning', async () => {
      const twoWeeks = await responseFor(quietWeekend);
      const short = await responseFor(quietWeekend, { to: '2026-12-12' });

      // Fri 11: cottage 2 has a same-day arrival. The weekend departures have no known next arrival: carried over (R5f).
      expect(twoWeeks.importWarnings).toEqual([]);
      expect(planned(twoWeeks)).toEqual([['2026-12-11', 2]]);
      expect(twoWeeks.carriedOver.map((t) => t.cottageNumber)).toEqual([3, 8, 11]);
      expect(short.importWarnings).toHaveLength(1);
      expect({ ...short, importWarnings: [] }).toEqual(twoWeeks);
    });

    it('schedules what a longer export adds: a Monday departure, and a Saturday arrival that cannot wait', async () => {
      const monday = await responseFor(withBooking('TEST0406/1', 5, '04/12/2026', '07/12/2026'));
      const saturday = await responseFor(withBooking('TEST0407/1', 3, '12/12/2026', '16/12/2026'));

      expect(planned(monday)).toEqual([
        ['2026-12-07', 5],
        ['2026-12-11', 2],
      ]);
      expect(planned(saturday)).toEqual([
        ['2026-12-11', 2],
        ['2026-12-12', 3],
      ]);
      expect(saturday.carriedOver.map((t) => t.cottageNumber)).toEqual([8, 11]);
      expect([monday.importWarnings, saturday.importWarnings]).toEqual([[], []]);
    });

    it('warns about a guest leaving on "from" or arriving on "to": such an export cannot list them', async () => {
      const leaving = await responseFor(withBooking('TEST0406/1', 5, '04/12/2026', '06/12/2026'), {
        from: '2026-12-06',
      });
      const arriving = await responseFor(withBooking('TEST0407/1', 5, '15/12/2026', '18/12/2026'), {
        to: '2026-12-15',
      });

      expect(leaving.importWarnings).toEqual([
        {
          level: 'WARNING',
          code: 'EXPORT_FROM_CONTRADICTED',
          message:
            'TEST0406/1 leaves on 06/12/2026, but an export from 06/12/2026 can\'t list it: check the "from" date, and ' +
            'that the report is Residents, Predicted',
        },
      ]);
      expect(arriving.importWarnings).toEqual([
        {
          level: 'WARNING',
          code: 'EXPORT_TO_CONTRADICTED',
          message:
            'TEST0407/1 arrives on 15/12/2026, but an export to 15/12/2026 can\'t list it: check the "to" date, and ' +
            'that the report is Residents, Predicted',
        },
      ]);
    });

    /** The no-cottage sample with other dates for TEST0502/1, which has no cottage. Dates as in the export: dd/MM/yyyy. */
    const withoutCottage = (arrival: string, out: string): string => {
      const noCottage = fixture('rezlynx-guest-list-no-cottage');
      const stay = '"08/12/2026 00:00:00","11/12/2026 00:00:00",""';
      expect(noCottage).toContain(stay);
      return noCottage.replace(stay, `"${arrival} 00:00:00","${out} 00:00:00",""`);
    };

    it('warns about a booking without a cottage leaving on "from": its dates count too', async () => {
      const body = await responseFor(withoutCottage('04/12/2026', '06/12/2026'), {
        from: '2026-12-06',
      });

      expect(body.importWarnings.map((w) => w.code)).toEqual([
        'EXPORT_FROM_CONTRADICTED',
        'NO_COTTAGE',
        'NO_COTTAGE',
        'UNKNOWN_COTTAGE',
      ]);
      expect(body.importWarnings[0]?.message).toMatch(/^TEST0502\/1 leaves on 06\/12\/2026,/);
    });

    it('warns about a booking without a cottage arriving on "to": its dates count too', async () => {
      const body = await responseFor(withoutCottage('15/12/2026', '18/12/2026'), {
        to: '2026-12-15',
      });

      expect(body.importWarnings.map((w) => w.code)).toEqual([
        'EXPORT_TO_CONTRADICTED',
        'NO_COTTAGE',
        'NO_COTTAGE',
        'UNKNOWN_COTTAGE',
      ]);
      expect(body.importWarnings[0]?.message).toMatch(/^TEST0502\/1 arrives on 15\/12\/2026,/);
    });

    it('answers 200 with all four warnings, in order, when "to" is before "from"', async () => {
      const body = await responseFor(quietWeekend, { from: '2026-12-14', to: '2026-12-08' });

      expect(body.importWarnings.map((w) => w.code)).toEqual([
        'EXPORT_STARTS_TOO_LATE',
        'EXPORT_ENDS_TOO_EARLY',
        'EXPORT_FROM_CONTRADICTED',
        'EXPORT_TO_CONTRADICTED',
      ]);
    });

    it('puts the export warnings before the warnings and notes about the file', async () => {
      const body = await responseFor(warningsSample, { from: '2026-12-07' });

      // TEST0301/1 leaves on Mon 7 Dec, so the file also contradicts "from".
      expect(body.importWarnings.map((w) => w.code)).toEqual([
        'EXPORT_STARTS_TOO_LATE',
        'EXPORT_FROM_CONTRADICTED',
        'UNKNOWN_COTTAGE',
        'ROOM_TYPE_MISMATCH',
        'UNKNOWN_ROOM_TYPE',
      ]);
    });

    it.each([
      ['exportFrom', 'missing', { from: null }],
      ['exportFrom', 'malformed', { from: '6/12/2026' }],
      ['exportFrom', 'not a calendar day', { from: '2026-02-30' }],
      ['exportTo', 'missing', { to: null }],
      ['exportTo', 'malformed', { to: '21/12/2026' }],
      ['exportTo', 'not a calendar day', { to: '2026-02-30' }],
    ])('rejects %s with a 400 when it is %s', async (field, _what, range) => {
      const res = await schedule(quietWeekend, week, range);

      expect(res.status).toBe(400);
      expect(messageOf(res)).toBe(`${field} must be a date YYYY-MM-DD`);
    });
  });

  it('a booking in cottage 14 gets no cleaning task', async () => {
    // Cottage 14 is staff accommodation, not schedulable in the seed (domain-model §3): a booking there is accepted
    // (14 is a known cottage, so no 400) but never becomes a task (R3). TEST0003/3 moved from 15 to 14, departs Sun 15.
    const inCottage14 = sample.replace('"15","PREMIUM_4"', '"14","STABLE"');

    const res = await schedule(inCottage14, '2026-11-09');

    expect(res.status).toBe(200);
    const body = res.body as WeekSchedule;
    const cottagesWithTasks = [
      ...body.assignments.map((a) => a.task),
      ...body.carriedOver,
      ...body.shortfall.map((s) => s.task),
    ].map((t) => t.cottageNumber);
    expect(cottagesWithTasks).not.toContain(14);
    expect(cottagesWithTasks).toEqual([5, 1, 4, 5, 6, 7, 8, 9, 11]);
  });

  it('rejects a missing or malformed weekStart with a 400', async () => {
    const missing = await schedule(sample);
    const malformed = await schedule(sample, '2026-11-9');

    expect([missing.status, malformed.status]).toEqual([400, 400]);
    expect(messageOf(missing)).toBe('weekStart must be a date YYYY-MM-DD');
    expect(messageOf(malformed)).toBe('weekStart must be a date YYYY-MM-DD');
  });

  it('rejects a weekStart that is not a Monday with a 400', async () => {
    const res = await schedule(sample, '2026-11-13'); // a Friday

    expect(res.status).toBe(400);
    expect(messageOf(res)).toBe('weekStart must be a Monday');
  });

  it('rejects a request without a CSV file with a 400', async () => {
    const res = await schedule(undefined, '2026-11-09');

    expect(res.status).toBe(400);
    expect(messageOf(res)).toBe('Attach the RezLynx Guest List CSV as "file"');
  });

  it('rejects an upload over 1 MB with a 413', async () => {
    const tooLarge = sample + ' '.repeat(1_000_001 - sample.length);

    const res = await schedule(tooLarge, '2026-11-09');

    expect(res.status).toBe(413);
  });

  describe('negative and boundary uploads', () => {
    const [header = '', firstRow = ''] = sample.split('\n'); // firstRow: TEST0001/1, cottage 1, 14/11 → 15/11

    it('rejects an empty file with a 400: no header, so every required column is missing', async () => {
      const res = await schedule('', '2026-11-09');

      expect(res.status).toBe(400);
      expect(messageOf(res)).toBe(
        'Missing required column(s): BookRef, Arrival, Departure, RoomID',
      );
    });

    it('accepts a header-only CSV as an empty export: 200 and an empty schedule', async () => {
      const res = await schedule(`${header}\n`, '2026-11-09');

      expect(res.status).toBe(200);
      const body = res.body as WeekSchedule;
      expect([body.assignments, body.carriedOver, body.shortfall]).toEqual([[], [], []]);
    });

    it('rejects a booking whose Departure is before its Arrival with a 400 naming the line', async () => {
      const swapped = firstRow.replace(
        '"14/11/2026 00:00:00","15/11/2026 00:00:00"',
        '"15/11/2026 00:00:00","14/11/2026 00:00:00"',
      );

      const res = await schedule(`${header}\n${swapped}\n`, '2026-11-09');

      expect(res.status).toBe(400);
      expect(messageOf(res)).toBe('line 2: Departure 14/11/2026 is not after Arrival 15/11/2026');
    });

    it('rejects the same BookRef twice with a 400 naming the ref and its lines', async () => {
      const sameRefCottage2 = firstRow.replace('"1","STABLE"', '"2","STABLE"');

      const res = await schedule(`${header}\n${firstRow}\n${sameRefCottage2}\n`, '2026-11-09');

      expect(res.status).toBe(400);
      expect(messageOf(res)).toBe('Duplicate BookRef(s): TEST0001/1 (lines 2, 3)');
    });

    it('rejects a file sent under another field name with a 400', async () => {
      const res = await schedule(sample, '2026-11-09', { field: 'csv' });

      expect(res.status).toBe(400);
      expect(messageOf(res)).toBe('Unexpected file field - csv');
    });

    it('rejects a file that is not a CSV export (PNG bytes) with a 400', async () => {
      const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);

      const res = await schedule(png, '2026-11-09', { filename: 'photo.png' });

      expect(res.status).toBe(400);
      expect(messageOf(res)).toBe(
        'Missing required column(s): BookRef, Arrival, Departure, RoomID',
      );
    });
  });

  it('rejects a CSV without a required column with a 400 naming it', async () => {
    const withoutDeparture = sample.replace('Arrival,Departure,', 'Arrival,');

    const res = await schedule(withoutDeparture, '2026-11-09');

    expect(res.status).toBe(400);
    expect(messageOf(res)).toBe('Missing required column(s): Departure');
  });
});
