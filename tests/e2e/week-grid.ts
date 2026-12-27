import { expect, type Locator, type Page } from '@playwright/test';

/** The week: a row for each housekeeper, a column for each day. */
export const weekGrid = (page: Page): Locator =>
  page.getByRole('table', { name: 'Cleaning schedule' });

/** The panel on the right with this heading. */
export const panel = (page: Page, name: 'Shortfall' | 'Carried over to next week'): Locator =>
  page.getByRole('region', { name, exact: true });

/** The day's place among the seven days, found by its column header, e.g. `Friday 13 Nov`. */
async function dayIndex(page: Page, day: string): Promise<number> {
  const headers = weekGrid(page).getByRole('columnheader');
  await expect(headers).toHaveCount(8); // "Housekeeper" and seven days
  const index = await headers.evaluateAll(
    (cells, text) => cells.findIndex((c) => c.textContent.includes(text)),
    day,
  );
  if (index < 1) throw new Error(`the grid has no column "${day}"`);
  return index - 1;
}

/** One cell, found as a screen reader names it: by row header and column header. */
export async function gridCell(page: Page, row: string, day: string): Promise<Locator> {
  return weekGrid(page)
    .getByRole('row')
    .filter({ has: page.getByRole('rowheader', { name: row, exact: true }) })
    .getByRole('cell')
    .nth(await dayIndex(page, day));
}

/** The day strip: the day's cottages, under its column header. */
export async function dayStrip(page: Page, day: string): Promise<Locator> {
  return weekGrid(page)
    .getByRole('row')
    .nth(1)
    .getByRole('cell')
    .nth(await dayIndex(page, day));
}
