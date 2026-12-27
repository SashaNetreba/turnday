import { fileURLToPath } from 'node:url';

import type { Page } from '@playwright/test';

export const fixture = (name: string): string =>
  fileURLToPath(new URL(`../fixtures/${name}`, import.meta.url));
export const sample = fixture('rezlynx-guest-list.sample.csv');
export const busy = fixture('rezlynx-guest-list-busy.sample.csv');
/** Cottage 3, two bookings without a cottage, and one in the unknown cottage 13. */
export const noCottage = fixture('rezlynx-guest-list-no-cottage.sample.csv');

const plusDays = (date: string, days: number): string =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/**
 * The manager's steps: open the page, upload the export, enter its dates, pick the week, ask for the schedule. By default
 * the export follows the README recipe: from the Sunday before the week, two weeks long.
 */
export async function showSchedule(
  page: Page,
  weekStart: string,
  csv: string | { name: string; mimeType: string; buffer: Buffer } = sample,
  { from = plusDays(weekStart, -1), to = plusDays(weekStart, 14) } = {},
): Promise<void> {
  await page.goto('/');
  await page.getByLabel('RezLynx Guest List CSV').setInputFiles(csv);
  await page.getByLabel('Export from').fill(from);
  await page.getByLabel('Export to').fill(to);
  await page.getByLabel('Week starting (Monday)').fill(weekStart);
  await page.getByRole('button', { name: 'Show schedule' }).click();
}
