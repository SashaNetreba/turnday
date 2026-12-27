import { readFileSync } from 'node:fs';

import { expect, test, type Locator, type Page } from '@playwright/test';

import { busy, fixture, noCottage, sample, showSchedule } from './show-schedule.js';
import { dayStrip, gridCell, panel, weekGrid } from './week-grid.js';

const quietWeekend = fixture('rezlynx-guest-list-quiet-weekend.sample.csv');

/** A design token's colour as the browser computes it (`rgb(…)`), so that a test names the role and not the colour. */
const colourToken = (page: Page, name: string): Promise<string> =>
  page.evaluate((token) => {
    const value = getComputedStyle(document.documentElement).getPropertyValue(token).trim();
    if (!CSS.supports('color', value)) throw new Error(`${token} is not a colour: "${value}"`);
    const probe = document.createElement('span');
    probe.style.color = value;
    document.body.append(probe);
    const colour = getComputedStyle(probe).color;
    probe.remove();
    return colour;
  }, name);

test('the manager uploads the sample week of Mon 9 Nov 2026 and sees who cleans what, and what is carried over', async ({
  page,
}) => {
  await showSchedule(page, '2026-11-09');

  // Fri 13: cottage 5 has a same-day arrival and is cleaned by H0 (same derivation as the API test), and by nobody else.
  await expect(await gridCell(page, 'Housekeeper H0', 'Friday 13 Nov')).toHaveText(
    'cottage 5 Stable 10:00 → 16:00',
  );
  await expect(await dayStrip(page, 'Friday 13 Nov')).toHaveText('1 of 1 covered 5 covered');

  // Sun 15: the departures that can wait until Monday are carried over to Mon 16 — cottage 11 among them.
  const cottage11 = panel(page, 'Carried over to next week')
    .getByRole('article')
    .filter({ hasText: /^Cottage 11 / });
  await expect(cottage11).toHaveCount(1);
  await expect(cottage11).toContainText('→ Mon 16 Nov');
});

test('the manager sees a reserve call and a shortfall in a busy week (Mon 16 Nov 2026)', async ({
  page,
}) => {
  await showSchedule(page, '2026-11-16', busy);

  // Mon 16: 8 same-day turnovers (cottages 1–8) for 5 regulars + 1 reserve. 1–5 go to the regulars, 6 to the reserve
  // R0 (a reserve call), 7 and 8 to shortfall; cottage 9 can wait and is deferred to Tue 17 (derivation in the PR).
  await expect(await gridCell(page, 'Reserve R0', 'Monday 16 Nov')).toHaveText(
    'cottage 6 Stable 10:00 → 16:00 Reserve call',
  );
  // Once: no housekeeper has cottage 6 that day as well.
  const cottage6 = weekGrid(page).getByRole('cell', { name: /^cottage 6 / });
  await expect(cottage6).toHaveCount(1);

  const cottage7 = panel(page, 'Shortfall').getByRole('article').filter({ hasText: 'Cottage 7 ' });
  await expect(cottage7).toHaveCount(1);
  await expect(cottage7).toContainText('Mon 16 Nov');
  await expect(cottage7.getByText('NO_STAFF', { exact: true })).toBeVisible();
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
  const grid = weekGrid(page);
  const tops = await Promise.all(
    [
      page.getByRole('list', { name: 'Import warnings' }),
      page.getByRole('list', { name: 'Import notes' }),
      grid,
    ].map(async (part) => (await part.boundingBox())?.y ?? NaN),
  );
  expect(tops).toEqual([...tops].sort((a, b) => a - b));

  // Mon 7: cottage 12 has a same-day arrival, so it is cleaned that day. 13 is in the warning, not in the table.
  await expect(await dayStrip(page, 'Monday 7 Dec')).toHaveText('1 of 1 covered 12 covered');
  await expect(await gridCell(page, 'Housekeeper H0', 'Monday 7 Dec')).toContainText('cottage 12 ');
  await expect(grid.getByRole('cell', { name: /cottage 13|13 (not )?covered/ })).toHaveCount(0);
});

test('an ordinary export shows no alert, no warnings and no notes', async ({ page }) => {
  await showSchedule(page, '2026-11-09');

  await expect(weekGrid(page)).toBeVisible();
  await expect(page.getByRole('list')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: /^Import/ })).toHaveCount(0);
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test.describe('bookings without a cottage', () => {
  test('an alert says how many there are, lists each one, and says what it means and what to do', async ({
    page,
  }) => {
    await showSchedule(page, '2026-12-07', noCottage);

    const alert = page.getByRole('alert');
    await expect(alert).toBeVisible();
    await expect(alert.getByRole('heading')).toHaveText('2 bookings have no cottage');
    await expect(alert.getByRole('listitem')).toHaveText([
      'TEST0502/1: Tue 8 Dec – Fri 11 Dec, STABLE',
      'TEST0503/1: Wed 9 Dec – Sat 12 Dec, PREMIUM_4',
    ]);
    await expect(alert.getByRole('paragraph')).toHaveText(
      'Their cleaning is not in this schedule, and a cottage one of these guests will arrive in may be cleaned too late. ' +
        'Allocate a cottage in RezLynx and import again.',
    );
  });

  test('the alert is above the other warnings and the schedule', async ({ page }) => {
    await showSchedule(page, '2026-12-07', noCottage);

    await expect(page.getByRole('alert')).toBeVisible();
    const top = async (part: Locator): Promise<number> => (await part.boundingBox())?.y ?? NaN;
    const alert = await top(page.getByRole('alert'));
    const warnings = await top(page.getByRole('list', { name: 'Import warnings' }));
    const grid = await top(weekGrid(page));
    expect(alert).toBeLessThan(warnings);
    expect(warnings).toBeLessThan(grid);
  });

  test('the alert is large and in the danger style', async ({ page }) => {
    await showSchedule(page, '2026-12-07', noCottage);

    const alert = page.getByRole('alert');
    await expect(alert).toHaveCSS('background-color', await colourToken(page, '--color-danger-bg'));
    await expect(alert).toHaveCSS('border-color', await colourToken(page, '--color-danger-strong'));
    await expect(alert).toHaveCSS('border-style', 'solid');

    const fontSize = (part: Locator): Promise<number> =>
      part.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    const cell = await gridCell(page, 'Housekeeper H0', 'Thursday 10 Dec');
    expect(await fontSize(alert.getByRole('listitem').first())).toBeGreaterThan(
      await fontSize(cell),
    );
  });

  test('the other warnings do not repeat them, and the rest of the week is planned', async ({
    page,
  }) => {
    await showSchedule(page, '2026-12-07', noCottage);

    await expect(
      page.getByRole('list', { name: 'Import warnings' }).getByRole('listitem'),
    ).toHaveText([
      'line 5: TEST0504/1 is in RoomID 13, which is not in the cottage table, so it gets no cleaning task',
    ]);
    // Cottage 3 on Thu 10 for H0 (same derivation as the API test), without a badge, and nothing else all week: the other
    // 41 of the 42 cells (six people, seven days) are empty.
    await expect(await gridCell(page, 'Housekeeper H0', 'Thursday 10 Dec')).toHaveText(
      'cottage 3 Stable 10:00 → no arrival known',
    );
    await expect(weekGrid(page).getByRole('cell', { name: /cottage/ })).toHaveCount(1);
    await expect(weekGrid(page).getByRole('cell', { name: '—', exact: true })).toHaveCount(41);
  });

  test('a single one is counted in the singular', async ({ page }) => {
    const lines = readFileSync(noCottage, 'utf8').split('\n');
    const one = lines.filter((line) => !line.startsWith('"TEST0503/1"')).join('\n');

    await showSchedule(page, '2026-12-07', {
      name: 'one.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(one),
    });

    const alert = page.getByRole('alert');
    await expect(alert.getByRole('heading')).toHaveText('1 booking has no cottage');
    await expect(alert.getByRole('listitem')).toHaveCount(1);
  });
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
  await expect(await dayStrip(page, 'Friday 11 Dec')).toHaveText('1 of 1 covered 2 covered');
  const [warningsTop = NaN, gridTop = NaN] = await Promise.all(
    [warnings, weekGrid(page)].map(async (part) => (await part.boundingBox())?.y),
  );
  expect(warningsTop).toBeLessThan(gridTop);
});

test('the same quiet week shows no warning when the export just covers it', async ({ page }) => {
  await showSchedule(page, '2026-12-07', quietWeekend, { from: '2026-12-06', to: '2026-12-15' });

  await expect(weekGrid(page)).toBeVisible();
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
  await expect(page.getByRole('table')).toHaveCount(0);
});
