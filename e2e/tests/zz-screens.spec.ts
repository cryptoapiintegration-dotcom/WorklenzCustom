import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect } from '../support/fixtures';
import { addLabelInDrawer, assignInDrawer, drawerOf, projectUrl, setDrawerPriority } from '../support/ui';
import { E2E_DIR } from '../support/env';

// Temporary evidence spec (TAS-125): Before/After screenshots. Not part of the PR.
const SHOTS = path.join(E2E_DIR, 'test-results', 'shots');
const VIEWPORT = { width: 1280, height: 800 };
const handleOf = (page: Page) => drawerOf(page).getByRole('separator', { name: 'Resize task drawer' });

async function dragTo(page: Page, targetWidth: number) {
  const box = (await handleOf(page).boundingBox())!;
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + box.width / 2, y);
  await page.mouse.down();
  await page.mouse.move(VIEWPORT.width - targetWidth, y, { steps: 10 });
  await page.mouse.up();
  await page.waitForTimeout(600);
}

for (const theme of ['light', 'dark'] as const) {
  test(`screenshots ${theme}`, async ({ workspace, openAs }) => {
    const { owner, member } = workspace;
    const name = 'Resizable drawer evidence task';
    const taskId = await owner.api.createTask(owner.seedProjectId, name, { status: 'To Do' });
    const page = await openAs(owner, { viewport: VIEWPORT });
    await page.addInitScript((value) => window.localStorage.setItem('theme', value), theme);
    await page.goto(projectUrl(owner.seedProjectId, taskId));
    await expect(drawerOf(page).getByRole('heading', { name })).toBeVisible();
    await setDrawerPriority(page, 'High');
    await assignInDrawer(page, member.name);
    await addLabelInDrawer(page, 'design');
    await addLabelInDrawer(page, 'frontend');
    await page.reload();
    await expect(drawerOf(page).getByRole('heading', { name })).toBeVisible();
    await expect(drawerOf(page).locator('.wl-details-field[data-details-set="true"]').first()).toBeVisible();
    await page.waitForTimeout(800);

    const hasHandle = (await handleOf(page).count()) > 0;
    if (!hasHandle) {
      await page.screenshot({ path: path.join(SHOTS, `before-${theme}-720.png`) });
      return;
    }
    await page.screenshot({ path: path.join(SHOTS, `after-${theme}-default-720.png`) });
    await dragTo(page, 420);
    await page.screenshot({ path: path.join(SHOTS, `after-${theme}-420.png`) });
    await dragTo(page, 1088);
    await page.screenshot({ path: path.join(SHOTS, `after-${theme}-wide-1088.png`) });
  });
}
