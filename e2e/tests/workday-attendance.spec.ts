import type { Locator } from '@playwright/test';
import { test, expect } from '../support/fixtures';

/** Reads an `HH:MM:SS` cell or counter as seconds. */
async function secondsOf(locator: Locator): Promise<number> {
  const [hours, minutes, seconds] = (await locator.innerText()).trim().split(':').map(Number);
  return hours * 3600 + minutes * 60 + seconds;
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
});
