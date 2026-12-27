import { expect, test, type Page } from '@playwright/test';

import { contrastProblems } from './contrast.js';
import { showMadeUpSchedule } from './made-up-schedule.js';
import { busy, fixture, noCottage, showSchedule } from './show-schedule.js';
import { weekGrid } from './week-grid.js';

test('the page is set in Inter, and nothing is loaded from another server', async ({
  page,
  baseURL,
}) => {
  const origins = new Set<string>();
  page.on('request', (r) => origins.add(new URL(r.url()).origin));

  await page.goto('/');

  await expect(page.getByRole('heading', { level: 1 })).toHaveCSS('font-family', /^"?Inter/);
  // The first family is only a wish: the font file must really have arrived.
  const loaded = await page.evaluate(async () => {
    await document.fonts.ready;
    return [...document.fonts].filter((f) => f.status === 'loaded').map((f) => f.family);
  });
  expect(loaded.join()).toContain('Inter');
  expect([...origins]).toEqual([baseURL]);
});

test('the header names the app, and its menu has only the screen that exists: Schedule', async ({
  page,
}) => {
  await page.goto('/');

  const header = page.getByRole('banner');
  await expect(header.getByText('Turnday', { exact: true })).toBeVisible();
  // Bookings, Team & availability and Time reports join the menu with their screens (TURN-52, TURN-49, TURN-53).
  const links = header.getByRole('navigation', { name: 'Main menu' }).getByRole('link');
  await expect(links).toHaveText(['Schedule']);
  await expect(links).toHaveAttribute('aria-current', 'page');

  await links.click();
  await expect(page.getByRole('button', { name: 'Show schedule' })).toBeVisible();
});

test.describe('every text has enough contrast to read (WCAG AA)', () => {
  const states: Record<string, (page: Page) => Promise<void>> = {
    'before an upload': async (page) => {
      await page.goto('/');
      await expect(page.getByRole('button', { name: 'Show schedule' })).toBeVisible();
    },
    'a busy week with a reserve call and a shortfall': async (page) => {
      await showSchedule(page, '2026-11-16', busy);
      await expect(weekGrid(page).getByText('Reserve call', { exact: true })).toBeVisible();
    },
    'a made-up week with every kind of cell, badge and shortfall': async (page) => {
      await showMadeUpSchedule(page);
      await expect(weekGrid(page).getByText('Tight', { exact: true })).toBeVisible();
    },
    'a week with bookings without a cottage': async (page) => {
      await showSchedule(page, '2026-12-07', noCottage);
      await expect(page.getByRole('alert')).toBeVisible();
    },
    'a week with import warnings and notes': async (page) => {
      await showSchedule(page, '2026-12-07', fixture('rezlynx-guest-list-warnings.sample.csv'));
      await expect(page.getByRole('list', { name: 'Import notes' })).toBeVisible();
    },
    'an error': async (page) => {
      await showSchedule(page, '2026-11-13'); // a Friday
      await expect(page.getByRole('alert')).toBeVisible();
    },
  };

  for (const [name, open] of Object.entries(states)) {
    test(name, async ({ page }) => {
      await open(page);

      const { measured, problems } = await contrastProblems(page);
      expect(problems).toEqual([]);
      expect(measured).toBeGreaterThan(5);
    });
  }

  // Not on a page yet, so the test adds them. The first check fails if the stylesheet doesn't know the class.
  for (const className of ['button button--secondary', 'badge badge--seventh']) {
    test(`"${className}", which no page uses yet`, async ({ page }) => {
      await page.goto('/');
      await page.getByRole('main').evaluate((main, name) => {
        const sample = document.createElement('button');
        sample.className = name;
        sample.textContent = 'Sample';
        main.append(sample);
      }, className);

      await expect(page.getByText('Sample', { exact: true })).not.toHaveCSS('border-radius', '0px');
      expect((await contrastProblems(page)).problems).toEqual([]);
    });
  }
});

test('every field has a visible border, also around the file', async ({ page }) => {
  await page.goto('/');

  // How strong the border is, is part of the contrast check above; it skips a field without a border.
  const fields = page.locator('input');
  await expect(fields).toHaveCount(4);
  for (const field of await fields.all()) await expect(field).toHaveCSS('border-style', 'solid');
});
