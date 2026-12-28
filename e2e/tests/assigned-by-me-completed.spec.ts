import type { Page } from '@playwright/test';
import { test, expect } from '../support/fixtures';
import type { Actor } from '../support/fixtures';
import { assignInDrawer, drawerOf, projectUrl, setDrawerStatus } from '../support/ui';

/** Hands the task over to `assignee` and moves it to Done, both through the task drawer. */
async function assignAndComplete(page: Page, owner: Actor, assignee: Actor, taskId: string, name: string) {
  const projectId = owner.seedProjectId;
  const drawer = drawerOf(page);
  await page.goto(projectUrl(projectId, taskId));
  await expect(drawer.getByRole('heading', { name })).toBeVisible();
  // The project view behind the drawer must be loaded: the assignee popup ignores clicks until it is.
  await expect(page.locator('[data-task-id]').first()).toBeVisible();

  await assignInDrawer(page, assignee.name);
  await expect
    .poll(async () => (await owner.api.getTask(taskId, projectId)).assignee_names.map((a) => a.name))
    .toEqual([assignee.name]);
  await setDrawerStatus(page, 'Done');
  await expect.poll(async () => (await owner.api.getTask(taskId, projectId)).statusName).toBe('Done');
}

/** The "Assigned by me" widget is not on Home until the user adds it. */
async function addAssignedByMeWidget(owner: Actor): Promise<void> {
  const { preferences } = await owner.api.must('GET', '/api/v1/home/preferences');
  preferences.layout.columns.main.unshift('assigned-by-me');
  await owner.api.must('PUT', '/api/v1/home/preferences', preferences);
}

test('a task I assigned and moved to Done is first in "Recently completed" on Home and My Tasks', async ({
  workspace,
  openAs,
}) => {
  const { owner, member } = workspace;
  const earlier = 'Earlier handover';
  const latest = 'Latest handover';
  const earlierId = await owner.api.createTask(owner.seedProjectId, earlier, { status: 'To Do' });
  const latestId = await owner.api.createTask(owner.seedProjectId, latest, { status: 'To Do' });

  const page = await openAs(owner);
  await assignAndComplete(page, owner, member, earlierId, earlier);
  await assignAndComplete(page, owner, member, latestId, latest);
  await addAssignedByMeWidget(owner);

  await test.step('the Home widget', async () => {
    await page.goto('/worklenz/home');
    const widget = page.locator('[data-home-widget-id="assigned-by-me"]');
    await widget.getByRole('tab', { name: 'Recently completed' }).click();

    // Columns: Task Name, Assignee, Project, Completed by, Completed.
    const rows = widget.locator('tbody tr.ant-table-row');
    await expect(rows).toHaveCount(2);
    const cells = rows.first().getByRole('cell');
    await expect(cells.nth(0)).toHaveText(latest);
    await expect(cells.nth(1)).toContainText(member.name);
    await expect(cells.nth(3)).toContainText(owner.name);

    await widget.getByRole('button', { name: 'View all completed tasks (2)' }).click();
  });

  await test.step('My Tasks', async () => {
    await expect(page).toHaveURL(/\/worklenz\/home\/my-tasks\?filter=assigned-by-me&tab=completed/);
    await expect(page.getByRole('tab', { name: 'Recently completed' })).toHaveAttribute('aria-selected', 'true');

    // Columns: ID, Task, Project, Assignee, Completed by, Completed.
    const rows = page.locator('.my-tasks-table-card tbody tr.ant-table-row');
    await expect(rows).toHaveCount(2);
    const cells = rows.first().getByRole('cell');
    await expect(cells.nth(1)).toHaveText(latest);
    await expect(cells.nth(3)).toContainText(member.name);
    await expect(cells.nth(4)).toContainText(owner.name);
  });
});
