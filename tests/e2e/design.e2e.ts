import { expect, test, type Page } from '@playwright/test';

import { contrastProblems } from './contrast.js';
import { busy, noCottage, showSchedule } from './show-schedule.js';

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
      await expect(page.getByRole('cell', { name: 'reserve call', exact: true })).toBeVisible();
    },
    'a week with bookings without a cottage': async (page) => {
      await showSchedule(page, '2026-12-07', noCottage);
      await expect(page.getByRole('alert')).toBeVisible();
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
});
