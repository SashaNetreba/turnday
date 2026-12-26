import { fileURLToPath } from 'node:url';

import { expect, test, type Page } from '@playwright/test';

const fixture = (name: string): string =>
  fileURLToPath(new URL(`../fixtures/${name}`, import.meta.url));
const sample = fixture('rezlynx-guest-list.sample.csv');
const busy = fixture('rezlynx-guest-list-busy.sample.csv');

const quietWeekend = fixture('rezlynx-guest-list-quiet-weekend.sample.csv');

const plusDays = (date: string, days: number): string =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/**
 * The manager's steps: open the page, upload the export, enter its dates, pick the week, ask for the schedule. By default
 * the export follows the README recipe: from the Sunday before the week, two weeks long.
 */
async function showSchedule(
  page: Page,
  weekStart: string,
  csv = sample,
  { from = plusDays(weekStart, -1), to = plusDays(weekStart, 14) } = {},
): Promise<void> {
  await page.goto('/');
  await page.getByLabel('RezLynx Guest List CSV').setInputFiles(csv);
  await page.getByLabel('Export from').fill(from);
  await page.getByLabel('Export to').fill(to);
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

test('the manager sees that the export is too short for the week above the schedule, and which dates to export', async ({
  page,
}) => {
  await showSchedule(page, '2026-12-07', quietWeekend, { from: '2026-12-07', to: '2026-12-14' });

  const warnings = page.getByRole('list', { name: 'Import warnings' });
  await expect(warnings.getByRole('listitem')).toHaveText([
    /^The export starts on 07\/12\/2026, .* export again from 06\/12\/2026 or earlier$/,
    /^The export ends on 14\/12\/2026, .* export again to 15\/12\/2026 or later$/,
  ]);
  const assignments = page.getByRole('table', { name: 'Assignments' });
  await expect(assignments.getByRole('cell', { name: 'Fri 11 Dec', exact: true })).toBeVisible();
  const [warningsTop = NaN, assignmentsTop = NaN] = await Promise.all(
    [warnings, assignments].map(async (part) => (await part.boundingBox())?.y),
  );
  expect(warningsTop).toBeLessThan(assignmentsTop);
});

test('the same quiet week shows no warning when the export just covers it', async ({ page }) => {
  await showSchedule(page, '2026-12-07', quietWeekend, { from: '2026-12-06', to: '2026-12-15' });

  await expect(page.getByRole('table', { name: 'Assignments' })).toBeVisible();
  await expect(page.getByRole('list')).toHaveCount(0);
});

test('both export dates say which dates and which report they mean', async ({ page }) => {
  await page.goto('/');

  const hint = 'The dates you chose in RezLynx (Residents, Predicted)';
  await expect(page.getByText(hint)).toBeVisible();
  await expect(page.getByLabel('Export from')).toHaveAccessibleDescription(hint);
  await expect(page.getByLabel('Export to')).toHaveAccessibleDescription(hint);
});

for (const missing of ['RezLynx Guest List CSV', 'Export from', 'Export to']) {
  test(`submitting without "${missing}" is blocked in the browser: nothing is sent to the API`, async ({
    page,
  }) => {
    const apiRequests: string[] = [];
    page.on('request', (r) => {
      if (r.url().includes('/api/')) apiRequests.push(r.url());
    });
    await page.goto('/');
    // Everything else is filled in, so the missing field alone blocks the form.
    if (missing !== 'RezLynx Guest List CSV')
      await page.getByLabel('RezLynx Guest List CSV').setInputFiles(sample);
    if (missing !== 'Export from') await page.getByLabel('Export from').fill('2026-11-08');
    if (missing !== 'Export to') await page.getByLabel('Export to').fill('2026-11-23');
    await page.getByLabel('Week starting (Monday)').fill('2026-11-09');

    await page.getByRole('button', { name: 'Show schedule' }).click();

    // The field is required, so the browser refuses to submit the form (constraint validation).
    const field = page.getByLabel(missing);
    expect(await field.evaluate((el: HTMLInputElement) => el.validity.valueMissing)).toBe(true);
    await expect(page.locator('form:invalid')).toHaveCount(1);
    await expect(page.getByRole('alert')).toHaveCount(0);
    expect(apiRequests).toEqual([]);
  });
}

test('the manager sees the reason when the week does not start on a Monday', async ({ page }) => {
  await showSchedule(page, '2026-11-13'); // a Friday

  await expect(page.getByRole('alert')).toHaveText('weekStart must be a Monday');
  await expect(page.getByRole('table', { name: 'Assignments' })).toHaveCount(0);
});
