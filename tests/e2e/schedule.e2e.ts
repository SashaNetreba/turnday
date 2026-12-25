import { fileURLToPath } from 'node:url';

import { expect, test, type Page } from '@playwright/test';

const fixture = (name: string): string =>
  fileURLToPath(new URL(`../fixtures/${name}`, import.meta.url));
const sample = fixture('rezlynx-guest-list.sample.csv');
const busy = fixture('rezlynx-guest-list-busy.sample.csv');

/** The manager's steps: open the page, upload the export, pick the week, ask for the schedule. */
async function showSchedule(page: Page, weekStart: string, csv = sample): Promise<void> {
  await page.goto('/');
  await page.getByLabel('RezLynx Guest List CSV').setInputFiles(csv);
  await page.getByLabel('Week starting (Monday)').fill(weekStart);
  await page.getByRole('button', { name: 'Show schedule' }).click();
}

test('the manager uploads the sample week of Mon 9 Nov 2026 and sees who cleans what, and what is carried over', async ({
  page,
}) => {
  await showSchedule(page, '2026-11-09');

  // Fri 13: cottage 5 has a same-day arrival and is cleaned by H0 (same derivation as the API test).
  const assignments = page.getByRole('table', { name: 'Assignments' });
  const friday5 = assignments
    .getByRole('row')
    .filter({ has: page.getByRole('cell', { name: 'Fri 13 Nov', exact: true }) })
    .filter({ has: page.getByRole('cell', { name: '5', exact: true }) });
  await expect(friday5).toHaveCount(1);
  await expect(friday5.getByRole('cell', { name: 'H0', exact: true })).toBeVisible();

  // Sun 15: the departures that can wait until Monday are carried over to Mon 16 — cottage 11 among them.
  const carriedOver = page.getByRole('table', { name: 'Carried over to next week' });
  const cottage11 = carriedOver
    .getByRole('row')
    .filter({ has: page.getByRole('cell', { name: '11', exact: true }) });
  await expect(cottage11).toHaveCount(1);
  await expect(cottage11.getByRole('cell', { name: 'Mon 16 Nov', exact: true })).toBeVisible();
});

test('the manager sees a reserve call and a shortfall in a busy week (Mon 16 Nov 2026)', async ({
  page,
}) => {
  await showSchedule(page, '2026-11-16', busy);

  // Mon 16: 8 same-day turnovers (cottages 1–8) for 5 regulars + 1 reserve. 1–5 go to the regulars, 6 to the reserve
  // R0 (a reserve call), 7 and 8 to shortfall; cottage 9 can wait and is deferred to Tue 17 (derivation in the PR).
  const assignments = page.getByRole('table', { name: 'Assignments' });
  const monday6 = assignments
    .getByRole('row')
    .filter({ has: page.getByRole('cell', { name: 'Mon 16 Nov', exact: true }) })
    .filter({ has: page.getByRole('cell', { name: '6', exact: true }) });
  await expect(monday6).toHaveCount(1);
  await expect(monday6.getByRole('cell', { name: 'R0', exact: true })).toBeVisible();
  await expect(monday6.getByRole('cell', { name: 'reserve call', exact: true })).toBeVisible();

  const shortfall = page.getByRole('table', { name: 'Shortfall' });
  const cottage7 = shortfall
    .getByRole('row')
    .filter({ has: page.getByRole('cell', { name: '7', exact: true }) });
  await expect(cottage7).toHaveCount(1);
  await expect(cottage7.getByRole('cell', { name: 'Mon 16 Nov', exact: true })).toBeVisible();
  await expect(cottage7.getByRole('cell', { name: 'NO_STAFF', exact: true })).toBeVisible();
});

test('the manager sees import warnings and notes above the schedule, and the rest of the week is still planned', async ({
  page,
}) => {
  await showSchedule(page, '2026-12-07', fixture('rezlynx-guest-list-warnings.sample.csv'));

  await expect(
    page.getByRole('list', { name: 'Import warnings' }).getByRole('listitem'),
  ).toHaveText([
    'line 3: TEST0302/1 is in RoomID 13, which is not in the cottage table, so it gets no cleaning task',
    'Cottage 3 is stable, but its RoomType "PREMIUM_4" is premium (line 4)',
  ]);
  await expect(page.getByRole('list', { name: 'Import notes' }).getByRole('listitem')).toHaveText([
    'Unknown RoomType "LODGE_2", not checked (lines 5, 8)',
  ]);

  // Warnings, then notes, then the schedule, from top to bottom.
  const assignments = page.getByRole('table', { name: 'Assignments' });
  const tops = await Promise.all(
    [
      page.getByRole('list', { name: 'Import warnings' }),
      page.getByRole('list', { name: 'Import notes' }),
      assignments,
    ].map(async (part) => (await part.boundingBox())?.y ?? NaN),
  );
  expect(tops).toEqual([...tops].sort((a, b) => a - b));

  // Mon 7: cottage 12 has a same-day arrival, so it is cleaned that day. 13 is in the warning, not in the table.
  const monday12 = assignments
    .getByRole('row')
    .filter({ has: page.getByRole('cell', { name: 'Mon 7 Dec', exact: true }) })
    .filter({ has: page.getByRole('cell', { name: '12', exact: true }) });
  await expect(monday12).toHaveCount(1);
  await expect(assignments.getByRole('cell', { name: '13', exact: true })).toHaveCount(0);
});

test('an ordinary export shows no warnings and no notes', async ({ page }) => {
  await showSchedule(page, '2026-11-09');

  await expect(page.getByRole('table', { name: 'Assignments' })).toBeVisible();
  await expect(page.getByRole('list')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: /^Import/ })).toHaveCount(0);
});

test('submitting without a file is blocked in the browser: nothing is sent to the API', async ({
  page,
}) => {
  const apiRequests: string[] = [];
  page.on('request', (r) => {
    if (r.url().includes('/api/')) apiRequests.push(r.url());
  });
  await page.goto('/');
  await page.getByLabel('Week starting (Monday)').fill('2026-11-09');

  await page.getByRole('button', { name: 'Show schedule' }).click();

  // The file input is required, so the browser refuses to submit the form (constraint validation).
  const file = page.getByLabel('RezLynx Guest List CSV');
  expect(await file.evaluate((el: HTMLInputElement) => el.validity.valueMissing)).toBe(true);
  await expect(page.locator('form:invalid')).toHaveCount(1);
  await expect(page.getByRole('alert')).toHaveCount(0);
  expect(apiRequests).toEqual([]);
});

test('the manager sees the reason when the week does not start on a Monday', async ({ page }) => {
  await showSchedule(page, '2026-11-13'); // a Friday

  await expect(page.getByRole('alert')).toHaveText('weekStart must be a Monday');
  await expect(page.getByRole('table', { name: 'Assignments' })).toHaveCount(0);
});
