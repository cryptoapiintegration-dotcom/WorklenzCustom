import type { Page } from '@playwright/test';
import { test, expect } from '../support/fixtures';
import type { ApiClient } from '../support/api';
import { assignInDrawer, drawerOf, openedDropdown, projectUrl, setDrawerStatus } from '../support/ui';

const NOT_COMPLETED_TITLE = 'Task is not completed';
const NOT_COMPLETED_TEXT = 'Please complete the task dependencies before proceeding';

/** Adds a "blocked by" dependency from the open drawer by searching for the blocker's name. */
async function addBlockedByDependency(page: Page, blockerName: string): Promise<void> {
  const drawer = drawerOf(page);
  await drawer.getByText('+ Add new dependency').click();
  await drawer.locator('input#taskName').fill(blockerName);
  await (await openedDropdown(page)).locator('.ant-select-item-option', { hasText: blockerName }).click();
  await expect(drawer.getByText('Blocked By', { exact: true })).toBeVisible();
}

/** Tries to move the task shown in the drawer to Done and expects the dependency rule to refuse it. */
async function expectDoneRejected(page: Page, api: ApiClient, taskId: string, projectId: string): Promise<void> {
  const drawer = drawerOf(page);
  await setDrawerStatus(page, 'Done');
  const notification = page.locator('.ant-notification-notice').filter({ hasText: NOT_COMPLETED_TITLE });
  await expect(notification).toContainText(NOT_COMPLETED_TEXT);
  await expect(drawer.locator('.task-drawer-status-select')).toContainText('To Do');

  // The refusal is not just cosmetic: the stored status is unchanged, also after a reload.
  expect((await api.getTask(taskId, projectId)).statusName).toBe('To Do');
  await page.reload();
  await expect(drawer.locator('.task-drawer-status-select')).toContainText('To Do');
  expect((await api.getTask(taskId, projectId)).statusName).toBe('To Do');
}

async function expectDonePersists(page: Page, api: ApiClient, taskId: string, projectId: string): Promise<void> {
  const drawer = drawerOf(page);
  await setDrawerStatus(page, 'Done');
  await expect(drawer.locator('.task-drawer-status-select')).toContainText('Done');
  await expect.poll(async () => (await api.getTask(taskId, projectId)).statusName).toBe('Done');
  await page.reload();
  await expect(drawer.locator('.task-drawer-status-select')).toContainText('Done');
}

test.describe('subtasks and dependencies', () => {
  test('a blocked task cannot be Done until its blocker is completed', async ({ workspace, openAs }) => {
    const { owner } = workspace;
    const projectId = owner.seedProjectId;
    const blockedId = await owner.api.createTask(projectId, 'Blocked task', { status: 'To Do' });
    const blockerId = await owner.api.createTask(projectId, 'Blocker task', { status: 'To Do' });

    const page = await openAs(owner);
    const drawer = drawerOf(page);
    await page.goto(projectUrl(projectId, blockedId));
    await expect(drawer.getByRole('heading', { name: 'Blocked task' })).toBeVisible();

    await addBlockedByDependency(page, 'Blocker task');
    await expect.poll(async () => (await owner.api.getDependencies(blockedId)).blocked_by.map((d) => [d.task_name, d.dependency_type]))
      .toEqual([['Blocker task', 'blocked_by']]);

    await expectDoneRejected(page, owner.api, blockedId, projectId);

    // Complete the blocker through its own drawer.
    await page.goto(projectUrl(projectId, blockerId));
    await expect(drawer.getByRole('heading', { name: 'Blocker task' })).toBeVisible();
    await expectDonePersists(page, owner.api, blockerId, projectId);

    // Now the blocked task can be completed, and stays completed.
    await page.goto(projectUrl(projectId, blockedId));
    await expect(drawer.getByRole('heading', { name: 'Blocked task' })).toBeVisible();
    await expectDonePersists(page, owner.api, blockedId, projectId);
  });

  test('a subtask with its own assignee blocks its parent from being Done', async ({ workspace, openAs }) => {
    const { owner, member } = workspace;
    const projectId = owner.seedProjectId;
    const parentId = await owner.api.createTask(projectId, 'Parent task', { status: 'To Do' });
    const blockerId = await owner.api.createTask(projectId, 'Subtask blocker', { status: 'To Do' });

    const page = await openAs(owner);
    const drawer = drawerOf(page);
    await page.goto(projectUrl(projectId, parentId));
    await expect(drawer.getByRole('heading', { name: 'Parent task' })).toBeVisible();

    // Create the subtask from the parent drawer.
    await drawer.getByRole('button', { name: '+ Add new sub task' }).click();
    await drawer.getByPlaceholder('Type your task and hit enter').fill('Child task');
    await page.keyboard.press('Enter');
    await expect(drawer.getByText('Child task')).toBeVisible();
    await expect.poll(async () => (await owner.api.getSubtasks(parentId)).map((t) => t.name)).toEqual(['Child task']);
    const [child] = await owner.api.getSubtasks(parentId);

    // The subtask has its own assignee (the parent has none).
    await page.goto(projectUrl(projectId, child.id));
    await expect(drawer.getByRole('heading', { name: 'Child task' })).toBeVisible();
    // The project view behind the drawer must be loaded: the assignee popup ignores clicks until it is.
    await expect(page.locator('[data-task-id]').first()).toBeVisible();
    const assignees = async () => (await owner.api.getTask(child.id, projectId)).assignee_names.map((a) => a.name);
    await expect(async () => {
      if ((await assignees()).length === 0) await assignInDrawer(page, member.name);
      await expect.poll(assignees, { timeout: 5_000 }).toEqual([member.name]);
    }).toPass({ timeout: 40_000 });
    expect((await owner.api.getTask(parentId, projectId)).assignee_names).toHaveLength(0);
    await page.reload();
    await expect(drawer.getByRole('heading', { name: 'Child task' })).toBeVisible();
    await expect(drawer.locator('.ant-avatar').first()).toBeVisible();

    // The subtask is blocked by another open task.
    await addBlockedByDependency(page, 'Subtask blocker');
    await expect.poll(async () => (await owner.api.getDependencies(child.id)).blocked_by.length).toBe(1);

    // Parent cannot be Done while a (nested) subtask is blocked by an open task.
    await page.goto(projectUrl(projectId, parentId));
    await expect(drawer.getByRole('heading', { name: 'Parent task' })).toBeVisible();
    await expectDoneRejected(page, owner.api, parentId, projectId);

    // Completing the blocker releases the parent.
    await page.goto(projectUrl(projectId, blockerId));
    await expect(drawer.getByRole('heading', { name: 'Subtask blocker' })).toBeVisible();
    await expectDonePersists(page, owner.api, blockerId, projectId);

    await page.goto(projectUrl(projectId, parentId));
    await expect(drawer.getByRole('heading', { name: 'Parent task' })).toBeVisible();
    await expectDonePersists(page, owner.api, parentId, projectId);
  });
});
