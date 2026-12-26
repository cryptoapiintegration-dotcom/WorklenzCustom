import type { Page } from '@playwright/test';
import { test, expect } from '../support/fixtures';
import { detailsToggleOf, drawerOf, projectUrl } from '../support/ui';

/**
 * Task drawer UX (TAS-118): one-step close at any subtask depth, a separate Back to parent,
 * and the Priority chip in the collapsed Details bar on the very first render.
 */
test.describe('task drawer UX', () => {
  async function seedNestedTasks(owner: { api: any; seedProjectId: string }) {
    const projectId = owner.seedProjectId;
    const rootId = await owner.api.createTask(projectId, 'Root task', { status: 'To Do' });
    const childId = await owner.api.createTask(projectId, 'Child task', { status: 'To Do', parentTaskId: rootId });
    const grandchildId = await owner.api.createTask(projectId, 'Grandchild task', {
      status: 'To Do',
      parentTaskId: childId,
    });
    return { projectId, rootId, childId, grandchildId };
  }

  async function openNested(page: Page, projectId: string, grandchildId: string) {
    await page.goto(projectUrl(projectId, grandchildId));
    await expect(drawerOf(page).getByRole('heading', { name: 'Grandchild task' })).toBeVisible();
  }

  test('X, backdrop click and Esc close the whole drawer from a nested subtask', async ({ workspace, openAs }) => {
    const { owner } = workspace;
    const { projectId, grandchildId } = await seedNestedTasks(owner);
    const page = await openAs(owner);
    const drawer = drawerOf(page);

    // X: one click closes everything, even three levels deep.
    await openNested(page, projectId, grandchildId);
    await drawer.locator('.ant-drawer-close').click();
    await expect(drawer).toHaveCount(0);

    // Backdrop click.
    await openNested(page, projectId, grandchildId);
    await page.locator('.ant-drawer-mask').click({ position: { x: 5, y: 200 } });
    await expect(drawer).toHaveCount(0);

    // Esc.
    await openNested(page, projectId, grandchildId);
    await page.keyboard.press('Escape');
    await expect(drawer).toHaveCount(0);
  });

  test('Back goes up exactly one level and the drawer stays open', async ({ workspace, openAs }) => {
    const { owner } = workspace;
    const { projectId, grandchildId } = await seedNestedTasks(owner);
    const page = await openAs(owner);
    const drawer = drawerOf(page);

    await openNested(page, projectId, grandchildId);
    await drawer.getByTestId('task-drawer-back').click();
    await expect(drawer.getByRole('heading', { name: 'Child task' })).toBeVisible();
    await drawer.getByTestId('task-drawer-back').click();
    await expect(drawer.getByRole('heading', { name: 'Root task' })).toBeVisible();
    // A top-level task has nothing to go back to.
    await expect(drawer.getByTestId('task-drawer-back')).toHaveCount(0);
    await expect(drawer).toHaveCount(1);
  });

  test('a High priority chip is shown in the collapsed Details bar on first render via direct URL', async ({
    workspace,
    openAs,
  }) => {
    const { owner } = workspace;
    const projectId = owner.seedProjectId;
    const highId = await owner.api.createTask(projectId, 'High priority task', { status: 'To Do', priority: 'High' });
    const mediumId = await owner.api.createTask(projectId, 'Medium priority task', { status: 'To Do' });
    const page = await openAs(owner);
    const drawer = drawerOf(page);
    const chip = (name: string) => drawer.locator('.wl-details-body .wl-chip__text', { hasText: name });

    // Direct URL: the drawer opens with the task already selected, Details stays collapsed.
    await page.goto(projectUrl(projectId, highId));
    await expect(drawer.getByRole('heading', { name: 'High priority task' })).toBeVisible();
    await expect(detailsToggleOf(page)).toHaveAttribute('aria-expanded', 'false');
    await expect(chip('High')).toBeVisible();

    // The default Medium priority never gets a chip.
    await page.goto(projectUrl(projectId, mediumId));
    await expect(drawer.getByRole('heading', { name: 'Medium priority task' })).toBeVisible();
    await expect(detailsToggleOf(page)).toHaveAttribute('aria-expanded', 'false');
    await expect(
      drawer.locator('.wl-details-body .wl-chip__text', { hasText: 'Medium' }).filter({ visible: true }),
    ).toHaveCount(0);
  });
});
