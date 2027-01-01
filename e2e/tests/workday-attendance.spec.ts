import type { Locator, Page } from '@playwright/test';
import { test, expect } from '../support/fixtures';
import { expectNoHorizontalOverflow, projectUrl, reloadInTheme, textContrasts } from '../support/ui';

/** Reads an `HH:MM:SS` cell or counter as seconds. */
async function secondsOf(locator: Locator): Promise<number> {
  const [hours, minutes, seconds] = (await locator.innerText()).trim().split(':').map(Number);
  return hours * 3600 + minutes * 60 + seconds;
}

/**
 * The tablet and phone header media queries both match at exactly 576px, so that width and its
 * neighbours must still show each control once and fit on screen.
 */
async function expectHeaderFitsAroundPhoneBreakpoint(page: Page, label: RegExp): Promise<void> {
  const header = page.locator('.ant-layout-header');
  for (const width of [575, 576, 577]) {
    await page.setViewportSize({ width, height: 800 });
    // Load at this width: after a resize the previous layout stays up for a debounce period.
    await page.reload();
    await expect(header.getByTestId('workday-control').first()).toHaveText(label);
    // The workspace switcher is the widest item and fills in last; phones do not have it.
    if (width >= 576) await expect(header).toContainText('E2E team owner');
    await expect(header.locator('.anticon-menu'), `one menu button at ${width}px`).toHaveCount(1);
    await expect(header.getByTestId('workday-control'), `one Run/Stop at ${width}px`).toHaveCount(1);
    await expect(header.locator('.anticon-bell'), `one bell at ${width}px`).toHaveCount(1);
    await expect(header.locator('.ant-avatar'), `one avatar at ${width}px`).toHaveCount(1);
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), {
        message: `no horizontal overflow at ${width}px`,
      })
      .toBeLessThanOrEqual(0);
  }
}

test('a workday started from the header survives a reload and shows up in attendance once stopped', async ({
  workspace,
  openAs,
}) => {
  const { owner } = workspace;
  // Wide enough for every header menu item; narrower headers fold the last ones into an overflow menu.
  const page = await openAs(owner, { viewport: { width: 1600, height: 900 } });
  await page.goto('/worklenz/projects');

  const control = page.getByTestId('workday-control');
  const elapsed = page.getByTestId('workday-elapsed');

  await expect(control).toHaveText('Run');
  await control.click();
  await expect(control).toContainText('Stop');
  await expect.poll(() => secondsOf(elapsed)).toBeGreaterThanOrEqual(2);
  const beforeReload = await secondsOf(elapsed);

  await page.reload();
  await expect(control).toContainText('Stop');
  expect(await secondsOf(elapsed)).toBeGreaterThanOrEqual(beforeReload);

  await control.click();
  await expect(control).toHaveText('Run');

  await page.getByRole('link', { name: 'Attendance', exact: true }).click();
  await expect(page).toHaveURL(/\/worklenz\/attendance/);
  await expect(page.getByTestId('attendance-timezone')).toBeVisible();

  const row = page.getByRole('row').filter({ hasText: owner.name });
  await expect(row).toContainText('Not working');
  // Columns after the expander: employee, status, last clock-in, last clock-out, today, week, range.
  await expect.poll(() => secondsOf(row.getByRole('cell').last())).toBeGreaterThanOrEqual(2);
  await row.getByRole('button', { name: 'Expand row' }).click();

  const details = page.getByTestId('workday-details');
  const sessions = details.getByTestId('workday-sessions').locator('tbody tr.ant-table-row');
  await expect(sessions).toHaveCount(1);
  expect(await secondsOf(sessions.first().getByRole('cell').last())).toBeGreaterThanOrEqual(2);
  await expect(details.getByTestId('workday-days').locator('tbody tr.ant-table-row')).toHaveCount(1);

  // Russian labels are the widest ones in this check.
  await page.evaluate(() => window.localStorage.setItem('i18nextLng', 'ru'));
  await page.reload();
  await expect(control).toHaveText('Начать');
  await expectHeaderFitsAroundPhoneBreakpoint(page, /^Начать$/);

  await control.click();
  await expect(control).toContainText('Стоп');
  await expectHeaderFitsAroundPhoneBreakpoint(page, /^Стоп/);

  await test.step('Attendance is readable in the dark theme and fits a 360px phone', async () => {
    await page.setViewportSize({ width: 1600, height: 900 });
    await page.evaluate(() => window.localStorage.setItem('i18nextLng', 'en'));
    await page.goto('/worklenz/attendance');
    await reloadInTheme(page, 'dark');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

    const expand = async () => {
      await expect(row).toContainText('Working');
      await row.getByRole('button', { name: 'Expand row' }).click();
      await expect(sessions).toHaveCount(2);
    };
    await expand();
    // The title, the note, the range picker, both tables and their status tags. Avatar initials are left
    // out: decoration next to the full name, coloured by the name's first letter and the same in both themes.
    await expect(async () => {
      const texts = await textContrasts(page.locator('.ant-layout-content *:not(.ant-avatar, .ant-avatar *)'));
      expect(texts.map(({ text }) => text)).toEqual(expect.arrayContaining(['Attendance', 'Employee', 'Working', owner.name]));
      expect(texts.filter(({ ratio }) => ratio < 4.5)).toEqual([]);
    }).toPass({ timeout: 20_000 });

    await page.setViewportSize({ width: 360, height: 800 });
    await page.reload();
    await expect(page.getByTestId('attendance-timezone')).toBeVisible();
    await expectNoHorizontalOverflow(page, 'Attendance at 360px');
    await expand();
    await expectNoHorizontalOverflow(page, 'Attendance with an expanded row at 360px');
  });

  await test.step('in the simplified UI the workday works and the task timer is gone', async () => {
    await page.setViewportSize({ width: 1600, height: 900 });
    const taskRow = page.locator('[data-task-id]').filter({ hasText: owner.seedTaskName });
    const timer = taskRow.locator('.anticon-play-circle');
    await page.goto(projectUrl(owner.seedProjectId));
    await expect(timer).toBeVisible();

    // The flag is UI-only, so it is switched in the answer the UI reads rather than on the shared backend.
    await page.route('**/api/v1/public/config', async route => {
      const response = await route.fetch();
      const json = await response.json();
      await route.fulfill({ response, json: { ...json, body: { ...json.body, simplified_ui: true } } });
    });
    await page.reload();
    await expect(taskRow).toBeVisible();
    await expect(timer).toHaveCount(0);

    await control.click();
    await expect(control).toHaveText('Run');
    await control.click();
    await expect(control).toContainText('Stop');
    await page.getByRole('link', { name: 'Attendance', exact: true }).click();
    await expect(page.getByTestId('attendance-timezone')).toBeVisible();
    await expect(row).toContainText('Working');
  });
});
