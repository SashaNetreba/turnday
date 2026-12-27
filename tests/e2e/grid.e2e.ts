import { expect, test, type Locator } from '@playwright/test';

import { shortfallByReason, showMadeUpSchedule } from './made-up-schedule.js';
import { busy, noCottage, showSchedule } from './show-schedule.js';
import { dayStrip, gridCell, panel, weekGrid } from './week-grid.js';

test('every shortfall reason the domain has is explained in a sentence, never by its code alone', async ({
  page,
}) => {
  await showMadeUpSchedule(page);

  const items = panel(page, 'Shortfall').getByRole('article');
  const reasons = Object.keys(shortfallByReason);
  await expect(items).toHaveCount(reasons.length);
  for (const reason of reasons) {
    const item = items.filter({ has: page.getByText(reason, { exact: true }) });
    await expect(item.getByRole('paragraph')).toHaveText(/^[A-Z].{20,}\.$/);
  }
  // R9a: the limit comes from the response; the made-up one is 5.
  const weeklyLimit = items.filter({ has: page.getByText('WEEKLY_LIMIT', { exact: true }) });
  await expect(weeklyLimit.getByRole('paragraph')).toHaveText(
    'Someone is free, but already has 5 shifts this week.',
  );
});

test('the title names the week, also across two months', async ({ page }) => {
  await page.goto('/');
  const title = page.getByRole('heading', { level: 1 });
  await expect(title).toHaveText('Weekly cleaning schedule');

  await showSchedule(page, '2026-11-09');
  await expect(title).toHaveText('Week of 9–15 Nov 2026');

  await showSchedule(page, '2026-11-30');
  await expect(title).toHaveText('Week of 30 Nov – 6 Dec 2026');
});

test.describe('the week grid', () => {
  test('has the days in columns, and the housekeepers in rows with the reserve last', async ({
    page,
  }) => {
    await showMadeUpSchedule(page);

    const grid = weekGrid(page);
    const days = ['Monday 7', 'Tuesday 8', 'Wednesday 9', 'Thursday 10', 'Friday 11'];
    for (const [i, day] of [...days, 'Saturday 12', 'Sunday 13'].entries())
      await expect(grid.getByRole('columnheader').nth(i + 1)).toHaveAccessibleName(`${day} Dec`);

    const people = ['H0', 'H1', 'H2', 'H3', 'H4'].map((id) => `Housekeeper ${id}`);
    const rows = grid.getByRole('rowheader');
    await expect(rows).toHaveCount(7);
    for (const [i, name] of [...people, 'Reserve R0', 'Not covered'].entries())
      await expect(rows.nth(i)).toHaveAccessibleName(name);
    await expect(rows.nth(0)).toHaveAccessibleDescription('1 / 5 shifts');
    await expect(rows.nth(5)).toHaveAccessibleDescription('Called only when needed');
    await expect(rows.nth(6)).toHaveAccessibleDescription('3 cleans without a person');
  });

  test('under each name are the shifts this week and the limit of 6', async ({ page }) => {
    await showSchedule(page, '2026-11-16', busy);

    // The limit is R9a's. H0 cleans cottage 2 on Monday and cottage 9 on Tuesday; H1 only cottage 3.
    const row = (name: string) => weekGrid(page).getByRole('rowheader', { name, exact: true });
    await expect(row('Housekeeper H0')).toHaveAccessibleDescription('2 / 6 shifts');
    await expect(row('Housekeeper H1')).toHaveAccessibleDescription('1 / 6 shifts');
    await expect(row('Reserve R0')).toHaveAccessibleDescription('Called only when needed');
  });

  test('a cell shows the cottage, its type, its window and what to watch out for', async ({
    page,
  }) => {
    await showMadeUpSchedule(page);

    const cells: [row: string, day: string, text: string][] = [
      ['Housekeeper H0', 'Monday 7', 'cottage 1 Stable 10:00 → 14:30 Tight'],
      // At risk is always tight too (R5b), so only the stronger word is shown, as in the mockup.
      ['Housekeeper H1', 'Tuesday 8', 'cottage 11 Premium 12:00 → 15:00 At risk'],
      // A time on another day names the weekday; from a week away also the date.
      ['Housekeeper H2', 'Wednesday 9', 'cottage 2 Stable Mon 10:00 → 16:00 Deferred'],
      ['Housekeeper H3', 'Wednesday 9', 'cottage 4 Stable 10:00 → Fri 16:00'],
      ['Housekeeper H4', 'Wednesday 9', 'cottage 5 Stable 10:00 → Wed 16 Dec 16:00'],
      ['Reserve R0', 'Thursday 10', 'cottage 6 Stable 10:00 → 16:00 Reserve call'],
      ['Housekeeper H0', 'Tuesday 8', '—'],
      ['Reserve R0', 'Monday 7', '—'],
    ];
    for (const [row, day, text] of cells)
      await expect(await gridCell(page, row, `${day} Dec`)).toHaveText(text);

    const reserve = await gridCell(page, 'Reserve R0', 'Thursday 10 Dec');
    await expect(reserve.locator('> *').first()).toHaveCSS('border-style', 'dashed');
    const regular = await gridCell(page, 'Housekeeper H0', 'Monday 7 Dec');
    await expect(regular.locator('> *').first()).toHaveCSS('border-style', 'solid');
  });

  test('the day strip counts the covered cleans and says what happens to each cottage', async ({
    page,
  }) => {
    await showSchedule(page, '2026-11-16', busy);
    // Mon 16: cottages 1–8 must be cleaned; five regulars and one reserve do 1–6. Cottage 9 waits until Tuesday.
    await expect(await dayStrip(page, 'Monday 16 Nov')).toHaveText(
      '6 of 8 covered 1 covered 2 covered 3 covered 4 covered 5 covered 6 covered 7 not covered 8 not covered',
    );
    await expect(await dayStrip(page, 'Tuesday 17 Nov')).toHaveText('1 of 1 covered 9 covered');
    await expect(await dayStrip(page, 'Wednesday 18 Nov')).toHaveText('No cleans due');

    await showMadeUpSchedule(page);
    // By cottage number, whatever happens to it. A carried-over clean isn't due, so it doesn't count.
    await expect(await dayStrip(page, 'Monday 7 Dec')).toHaveText(
      '1 of 2 covered 1 covered 9 not covered 10 carried over',
    );
  });

  test('the day strip says how many are carried over on a day with nothing due', async ({
    page,
  }) => {
    // Sun 15: nine departures, all of them can wait until Monday.
    await showSchedule(page, '2026-11-09');
    await expect(await dayStrip(page, 'Sunday 15 Nov')).toHaveText(
      /^\s*No cleans due · 9 carried over\s+1 carried over\s+4 carried over/,
    );

    await showMadeUpSchedule(page);
    await expect(await dayStrip(page, 'Saturday 12 Dec')).toHaveText(
      'No cleans due · 1 carried over 8 carried over',
    );
    await expect(await dayStrip(page, 'Friday 11 Dec')).toHaveText('No cleans due');
  });

  // 390: the grid at its narrowest. 1280 and 1440: beside the panels.
  for (const width of [390, 1280, 1440])
    test(`a shortfall code stays on one line inside its card, on a page ${String(width)} px wide`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 844 });
      await showMadeUpSchedule(page);

      for (const reason of Object.keys(shortfallByReason)) {
        const code = weekGrid(page).getByText(reason, { exact: true });
        const { lines, spaceLeft } = await code.evaluate((badge) => {
          const text = document.createRange();
          text.selectNodeContents(badge);
          const card = badge.parentElement;
          if (card === null) throw new Error('the badge is in no card');
          const inside =
            card.getBoundingClientRect().right - parseFloat(getComputedStyle(card).paddingRight);
          return {
            lines: new Set([...text.getClientRects()].map((r) => Math.round(r.top))).size,
            spaceLeft: inside - badge.getBoundingClientRect().right,
          };
        });
        expect(lines, `${reason}: lines`).toBe(1);
        expect(spaceLeft, `${reason}: space left in the card, px`).toBeGreaterThanOrEqual(0);
      }
    });

  // 1280: the narrowest page with the panels beside the grid. 1440: the mockup's width.
  for (const width of [1280, 1440])
    test(`all seven days are in view on a page ${String(width)} px wide, and no text is cut off`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      await showMadeUpSchedule(page);

      const box = page.getByRole('region', { name: 'Cleaning schedule, scrolls sideways' });
      await expect(box.getByRole('columnheader')).toHaveCount(8);
      const result = await box.evaluate((el) => {
        const view = el.getBoundingClientRect();
        const cells = [...el.querySelectorAll('th, td')];
        const name = (part: Element): string =>
          `${part.tagName}.${part.className}: ${part.textContent}`;
        const outside = cells.filter((cell) => {
          const { left, right } = cell.getBoundingClientRect();
          return left < view.left - 0.5 || right > view.right + 0.5;
        });
        // Inline parts have no box of their own (clientWidth 0); the texts for screen readers are cut off on purpose.
        const cut = cells
          .flatMap((cell) => [cell, ...cell.querySelectorAll('*')])
          .filter((part) => part.closest('.visually-hidden') === null && part.clientWidth > 0)
          .filter((part) => part.scrollWidth > part.clientWidth);
        return { cells: cells.length, outside: outside.map(name), cut: cut.map(name) };
      });
      // Housekeeper and 7 days, 7 day strips, then 7 rows of 8.
      expect(result).toEqual({ cells: 8 + 7 + 7 * 8, outside: [], cut: [] });
      await expect(page.locator('.week-more')).toHaveCount(0);
    });

  test('on a narrow screen a shadow on the right edge says that more days follow, until Sunday is in view', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await showMadeUpSchedule(page);

    const box = page.getByRole('region', { name: 'Cleaning schedule, scrolls sideways' });
    const shadow = page.locator('.week-more');
    await expect(shadow).toBeVisible();
    await expect(shadow).toHaveCSS('background-image', /gradient/);
    const right = async (part: Locator) => {
      const rect = await part.boundingBox();
      return (rect?.x ?? NaN) + (rect?.width ?? NaN);
    };
    expect(Math.abs((await right(shadow)) - (await right(box)))).toBeLessThanOrEqual(1);

    await box.evaluate((el) => {
      el.scrollLeft = el.scrollWidth;
    });
    await expect(shadow).toHaveCount(0);
    await box.evaluate((el) => {
      el.scrollLeft = 0;
    });
    await expect(shadow).toBeVisible();
  });

  test('the panels are beside the grid from 1280 px, and under it below that', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await showMadeUpSchedule(page);

    const box = page.getByRole('region', { name: 'Cleaning schedule, scrolls sideways' });
    const place = async () => {
      const [grid, shortfall, carried] = await Promise.all(
        [box, panel(page, 'Shortfall'), panel(page, 'Carried over to next week')].map((part) =>
          part.boundingBox(),
        ),
      );
      if (!grid || !shortfall || !carried) throw new Error('the grid or a panel is not visible');
      return { grid, shortfall, carried };
    };

    const wide = await place();
    expect(wide.shortfall.x).toBeGreaterThanOrEqual(wide.grid.x + wide.grid.width);
    expect(wide.carried.x).toBe(wide.shortfall.x);
    const pageOverflow = await page
      .locator('html')
      .evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(pageOverflow).toBe(0);

    await page.setViewportSize({ width: 1279, height: 900 });
    const narrow = await place();
    expect(narrow.shortfall.y).toBeGreaterThanOrEqual(narrow.grid.y + narrow.grid.height);
  });

  test('the "Not covered" row has each shortfall on its last possible day, and carried-over cleans on their departure day', async ({
    page,
  }) => {
    await showMadeUpSchedule(page);

    const days: [day: string, text: string][] = [
      // Cottage 9 is planned for this Monday but left last week; 10 has waited since the week before: both on the first day.
      ['Monday 7', 'cottage 9 Stable Sat 10:00 → 12:00 DEADLINE_PASSED cottage 10 → Mon 14 Dec'],
      ['Tuesday 8', ''], // cottage 7 left today, but could still be cleaned until Thursday
      ['Wednesday 9', ''],
      ['Thursday 10', 'cottage 7 Stable Tue 10:00 → Fri 12:00 At risk NO_STAFF'],
      ['Friday 11', ''],
      ['Saturday 12', 'cottage 8 → Mon 14 Dec'],
      ['Sunday 13', 'cottage 12 Premium 10:00 → 16:00 WEEKLY_LIMIT'],
    ];
    for (const [day, text] of days)
      await expect(await gridCell(page, 'Not covered', `${day} Dec`)).toHaveText(text);

    const saturday = await gridCell(page, 'Not covered', 'Saturday 12 Dec');
    await expect(saturday.locator('> *').first()).toHaveCSS('border-style', 'dashed');
    const sunday = await gridCell(page, 'Not covered', 'Sunday 13 Dec');
    await expect(sunday.locator('> *').first()).toHaveCSS('border-style', 'solid');
  });

  test('scrolls in its own box on a narrow screen; the page itself does not', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await showSchedule(page, '2026-11-16', busy);

    const box = page.getByRole('region', { name: 'Cleaning schedule, scrolls sideways' });
    await expect(box).toBeVisible();
    const pageOverflow = await page
      .locator('html')
      .evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(pageOverflow).toBe(0);

    // With the keyboard alone: the box takes the focus, and the arrow key brings Sunday into view.
    const sunday = weekGrid(page).getByRole('columnheader', { name: 'Sunday 22 Nov' });
    await box.scrollIntoViewIfNeeded();
    await expect(sunday).not.toBeInViewport();
    await box.focus();
    await expect(box).toBeFocused();
    await expect(async () => {
      await page.keyboard.press('ArrowRight');
      await expect(sunday).toBeInViewport({ timeout: 50 });
    }).toPass({ timeout: 5000, intervals: [20] });
  });

  test('the legend explains what the grid shows', async ({ page }) => {
    await showSchedule(page, '2026-11-09');

    const legend = page.getByRole('note', { name: 'Legend' });
    for (const text of ['Tight:', 'At risk:', 'Deferred:', 'Dashed purple:', 'not covered'])
      await expect(legend).toContainText(text);
    // In the mockup, but not on this page: they come with the housekeepers' start and stop.
    await expect(legend).not.toContainText(/cleaned|cleaning now/);
  });
});

test.describe('the panels', () => {
  test('list each shortfall and each carried-over clean with its day and window', async ({
    page,
  }) => {
    await showMadeUpSchedule(page);

    const shortfall = panel(page, 'Shortfall').getByRole('article');
    const cottage7 = shortfall.filter({
      has: page.getByRole('heading', { name: 'Cottage 7 · Stable', exact: true }),
    });
    await expect(cottage7).toContainText('NO_STAFF Thu 10 Dec');
    await expect(cottage7).toContainText(
      'Guests out Tue 8 Dec 10:00 → next guests Fri 11 Dec 12:00',
    );

    const carried = panel(page, 'Carried over to next week').getByRole('article');
    await expect(carried).toHaveText([
      'Cottage 8 · Stable → Mon 14 Dec Next guests arrive Tue 15 Dec 16:00',
      'Cottage 10 · Stable → Mon 14 Dec No next arrival known',
    ]);
  });

  test('say so when there is nothing in them, each on its own', async ({ page }) => {
    const noShortfall = panel(page, 'Shortfall').getByText('No shortfall this week');
    const noneCarried = panel(page, 'Carried over to next week').getByText(
      'Nothing carried over to next week',
    );

    await showSchedule(page, '2026-12-07', noCottage); // one clean, covered
    await expect(noShortfall).toBeVisible();
    await expect(noneCarried).toBeVisible();

    await showSchedule(page, '2026-11-16', busy); // cottages 7 and 8 short, nothing carried
    await expect(noneCarried).toBeVisible();
    await expect(noShortfall).toHaveCount(0);

    await showSchedule(page, '2026-11-09'); // nothing short, Sunday's departures carried
    await expect(noShortfall).toBeVisible();
    await expect(noneCarried).toHaveCount(0);
  });
});
