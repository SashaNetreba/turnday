import 'reflect-metadata';

import { readFileSync } from 'node:fs';
import type { Server } from 'node:http';

import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { WeekSchedule } from '@turnday/domain';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/configure-app.js';

const sample = readFileSync(
  new URL('../../../tests/fixtures/rezlynx-guest-list.sample.csv', import.meta.url),
  'utf8',
);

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

/** POST /api/schedule with a CSV upload and a week start, as the web page sends it. */
const schedule = (
  csv: string | Buffer | undefined,
  weekStart?: string,
  { field = 'file', filename = 'guest-list.csv' } = {},
): request.Test => {
  let req = request(app.getHttpServer()).post('/api/schedule');
  if (csv !== undefined) req = req.attach(field, Buffer.from(csv), filename);
  if (weekStart !== undefined) req = req.field('weekStart', weekStart);
  return req;
};

/** The `message` of a Nest error response. */
const messageOf = (res: request.Response): string => (res.body as { message: string }).message;

describe('POST /api/schedule — CSV upload + week start → schedule (ADR 0006)', () => {
  it('schedules the sample week Mon 9 – Sun 15 Nov 2026 with the seed team H0–H4 + R0', async () => {
    const res = await schedule(sample, '2026-11-09');

    expect(res.status).toBe(200);
    const body = res.body as WeekSchedule;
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

  it('rejects a RoomID that is not in the cottage table with a 400 naming it', async () => {
    const withCottage13 = sample.replace('"15","PREMIUM_4"', '"13","PREMIUM_4"');

    const res = await schedule(withCottage13, '2026-11-09');

    expect(res.status).toBe(400);
    expect(messageOf(res)).toBe('RoomID(s) not in the cottage table: 13');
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
