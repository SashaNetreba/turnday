import {
  BadRequestException,
  Body,
  Controller,
  HttpCode,
  Post,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { localDate, type PlanningWeek, type WeekSchedule } from '@turnday/domain';
import { GuestListError } from '@turnday/rezlynx-csv';

import { scheduleFromCsv, UnknownCottageError } from './schedule-from-csv.js';

/** The part of an uploaded file this endpoint reads. */
interface UploadedCsv {
  readonly buffer: Buffer;
}

/** A RezLynx export of a few weeks is a few kB; 1 MB leaves plenty of room and stops an accidental large upload. */
const MAX_CSV_BYTES = 1_000_000;

@Controller('schedule')
export class ScheduleController {
  /** Thin adapter (CLAUDE.md): validate input → schedule → map errors to 400. */
  @Post()
  @HttpCode(200)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_CSV_BYTES, files: 1 } }))
  schedule(
    @UploadedFile() file: UploadedCsv | undefined,
    @Body('weekStart') weekStart: unknown,
  ): WeekSchedule {
    if (file === undefined) {
      throw new BadRequestException('Attach the RezLynx Guest List CSV as "file"');
    }
    const week = planningWeek(weekStart);
    try {
      return scheduleFromCsv(file.buffer.toString('utf8'), week);
    } catch (error) {
      if (error instanceof GuestListError || error instanceof UnknownCottageError) {
        throw new BadRequestException(error.message);
      }
      throw error;
    }
  }
}

/** `YYYY-MM-DD`, a real calendar day, and a Monday (ADR 0006: an API policy; the domain's week is weekday-free, R1). */
function planningWeek(weekStart: unknown): PlanningWeek {
  const format = 'weekStart must be a date YYYY-MM-DD';
  if (typeof weekStart !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(weekStart)) {
    throw new BadRequestException(format);
  }
  let start;
  try {
    start = localDate(weekStart);
  } catch {
    throw new BadRequestException(format);
  }
  // Calendar arithmetic on the given date only — no clock is read.
  if (new Date(`${start}T00:00:00Z`).getUTCDay() !== 1) {
    throw new BadRequestException('weekStart must be a Monday');
  }
  return { start };
}
