import type { Page } from '@playwright/test';
import { test, expect } from '../support/fixtures';
import { detailsToggleOf, drawerOf, projectUrl, setDrawerPriority } from '../support/ui';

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

  test('the collapsed Details bar shows a chip for a chosen priority on first render, and none without one', async ({
    workspace,
    openAs,
  }) => {
    const { owner } = workspace;
    const projectId = owner.seedProjectId;
    const highId = await owner.api.createTask(projectId, 'High priority task', { status: 'To Do', priority: 'High' });
    const unsetId = await owner.api.createTask(projectId, 'Unprioritised task', { status: 'To Do' });
    const page = await openAs(owner);
    const drawer = drawerOf(page);
    const chip = (name: string) => drawer.locator('.wl-details-body .wl-chip__text', { hasText: name });

    // Direct URL: the drawer opens with the task already selected, Details stays collapsed.
    await page.goto(projectUrl(projectId, highId));
    await expect(drawer.getByRole('heading', { name: 'High priority task' })).toBeVisible();
    await expect(detailsToggleOf(page)).toHaveAttribute('aria-expanded', 'false');
    await expect(chip('High')).toBeVisible();

    // Nobody chose a priority: it stays "No priority" and gets no chip.
    await page.goto(projectUrl(projectId, unsetId));
    await expect(drawer.getByRole('heading', { name: 'Unprioritised task' })).toBeVisible();
    await expect(detailsToggleOf(page)).toHaveAttribute('aria-expanded', 'false');
    await expect(
      drawer.locator('.wl-details-body .wl-chip__text', { hasText: /Medium|No priority/ }).filter({ visible: true }),
    ).toHaveCount(0);
    expect((await owner.api.getTask(unsetId, projectId)).priority_id).toBeNull();
  });

  test('priority is set and cleared from the drawer and the task moves between priority groups', async ({
    workspace,
    openAs,
  }) => {
    const { owner } = workspace;
    const projectId = owner.seedProjectId;
    const taskId = await owner.api.createTask(projectId, 'Triage me', { status: 'To Do' });
    const page = await openAs(owner);
    const drawer = drawerOf(page);
    const storedPriority = async () => (await owner.api.getTask(taskId, projectId)).priority_id;

    // Group the list by priority: the header behind the drawer shows each group's task count.
    const header = (name: string) =>
      page.locator('div.flex.items-center', { hasText: new RegExp(`^${name}\\(\\d+\\)$`) }).first();
    const countOf = async (name: string) => Number(/\((\d+)\)/.exec((await header(name).textContent()) ?? '')?.[1]);

    await page.goto(projectUrl(projectId));
    await page.getByRole('button', { name: /Group by/ }).click();
    // The choice is saved to the server after a debounce; leaving the page earlier loses it.
    const saved = page.waitForResponse((response) => response.url().includes('/update-pinned-view') && response.ok());
    await page.locator('button.w-full', { hasText: 'Priority' }).click();
    await saved;
    await expect(header('No priority')).toBeVisible();
    await page.goto(projectUrl(projectId, taskId));
    await expect(drawer.getByRole('heading', { name: 'Triage me' })).toBeVisible();
    await expect(header('No priority')).toBeVisible();
    const unprioritised = await countOf('No priority');
    const high = await countOf('High');

    await setDrawerPriority(page, 'High');
    await expect.poll(storedPriority).not.toBeNull();
    await expect.poll(() => countOf('High')).toBe(high + 1);
    await expect.poll(() => countOf('No priority')).toBe(unprioritised - 1);

    await setDrawerPriority(page, 'No priority');
    await expect.poll(storedPriority).toBeNull();
    await expect.poll(() => countOf('High')).toBe(high);
    await expect.poll(() => countOf('No priority')).toBe(unprioritised);

    // "Move to" opened near the bottom of the window must still show every group.
    await page.goto(projectUrl(projectId));
    await page.locator(`[data-task-id="${taskId}"]`).getByText('Triage me').click({ button: 'right' });
    const moveTo = page.locator('button[aria-haspopup="true"]', { hasText: 'Move to' });
    const { y } = (await moveTo.boundingBox())!;
    await page.setViewportSize({ width: 1280, height: Math.ceil(y) + 80 });
    await moveTo.hover();
    await expect(page.getByRole('listitem').getByRole('button', { name: 'No priority' })).toBeInViewport({ ratio: 1 });
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto(projectUrl(projectId, taskId));

    // Both survive a reload: the drawer says "No priority", not a default.
    await page.reload();
    await expect(drawer.getByRole('heading', { name: 'Triage me' })).toBeVisible();
    await detailsToggleOf(page).click();
    await expect(drawer.locator('.wl-details-body').getByTitle('No priority')).toBeVisible();
  });
});
