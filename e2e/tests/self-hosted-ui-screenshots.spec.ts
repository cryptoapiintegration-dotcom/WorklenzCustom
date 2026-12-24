import path from 'node:path';
import { test } from '../support/fixtures';
import { setOrganizationLicense } from '../support/db';
import type { LicenseKey } from '../support/db';
import { drawerOf, expandDetails, projectUrl } from '../support/ui';

/**
 * Evidence capture, not an assertion suite: set E2E_SCREENSHOT_DIR (and optionally E2E_SCREENSHOT_LABEL,
 * e.g. "before" / "after") to save Light/Dark screenshots of the header, the task drawer and Admin Center for a
 * self-hosted organization that still carries a TRIAL (9999 days) or FREE license. Skipped otherwise.
 */
const outDir = process.env.E2E_SCREENSHOT_DIR;
const label = process.env.E2E_SCREENSHOT_LABEL ?? 'after';

test.skip(!outDir, 'set E2E_SCREENSHOT_DIR to capture screenshots');

const LICENSES: LicenseKey[] = ['TRIAL', 'FREE'];

for (const license of LICENSES) for (const theme of ['light', 'dark'] as const) {
  test(`capture ${label} screenshots (${license} license, ${theme})`, async ({ createActor, openAs }) => {
    const owner = await createActor('owner');
    await setOrganizationLicense(owner.email, license);
    const taskId = await owner.api.createTask(owner.seedProjectId, `Screenshot task ${theme}`, { status: 'To Do' });
    const page = await openAs(owner, { viewport: { width: 1440, height: 900 } });
    await page.addInitScript((value) => window.localStorage.setItem('theme', value), theme);
    const shot = (name: string) => path.join(outDir!, `${label}-${license.toLowerCase()}-${theme}-${name}.png`);

    await page.goto('/worklenz/home');
    await page.locator('header, .ant-layout-header').first().waitFor();
    await page.waitForTimeout(1500);
    await page.screenshot({ path: shot('header'), clip: { x: 0, y: 0, width: 1440, height: 180 } });

    await page.goto(projectUrl(owner.seedProjectId, taskId));
    await drawerOf(page).waitFor();
    await expandDetails(page);
    await page.waitForTimeout(1000);
    await page.screenshot({ path: shot('task-drawer') });

    await page.goto('/worklenz/admin-center/overview');
    await page.locator('.wl-sidebar-menu').waitFor();
    await page.waitForTimeout(1500);
    await page.screenshot({ path: shot('admin-center') });
  });
}
