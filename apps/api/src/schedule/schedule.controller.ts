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
import { localDate, type LocalDate, type PlanningWeek } from '@turnday/domain';
import { GuestListError } from '@turnday/rezlynx-csv';

import { scheduleFromCsv, type ScheduleResponse } from './schedule-from-csv.js';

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
    @Body('exportFrom') exportFrom: unknown,
    @Body('exportTo') exportTo: unknown,
  ): ScheduleResponse {
    if (file === undefined) {
      throw new BadRequestException('Attach the RezLynx Guest List CSV as "file"');
    }
    const week = planningWeek(weekStart);
    // The dates chosen in RezLynx, unchanged. Too tight for the week is a warning, never a 400 (R17).
    const range = {
      from: dateField('exportFrom', exportFrom),
      to: dateField('exportTo', exportTo),
    };
    try {
      return scheduleFromCsv(file.buffer.toString('utf8'), week, range);
    } catch (error) {
      if (error instanceof GuestListError) throw new BadRequestException(error.message);
      throw error;
    }
  }
}

/** `YYYY-MM-DD` and a real calendar day (`localDate` checks both); otherwise a 400 naming the field. */
function dateField(name: string, value: unknown): LocalDate {
  const format = `${name} must be a date YYYY-MM-DD`;
  if (typeof value !== 'string') throw new BadRequestException(format);
  try {
    return localDate(value);
  } catch {
    throw new BadRequestException(format);
  }
}

/** A date and a Monday (ADR 0006: an API policy; the domain's week is weekday-free, R1). */
function planningWeek(weekStart: unknown): PlanningWeek {
  const start = dateField('weekStart', weekStart);
  // Calendar arithmetic on the given date only — no clock is read.
  if (new Date(`${start}T00:00:00Z`).getUTCDay() !== 1) {
    throw new BadRequestException('weekStart must be a Monday');
  }
  return { start };
}
