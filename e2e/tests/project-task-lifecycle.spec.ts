import { test, expect } from '../support/fixtures';
import {
  addLabelInDrawer,
  assignInDrawer,
  drawerOf,
  expandDetails,
  renameInDrawer,
  setDescriptionInDrawer,
  setDrawerPriority,
  setDrawerStatus,
} from '../support/ui';

test('create a project and a task, edit it, move it To Do -> Doing -> Done, and see it persisted in list, board and API', async ({
  workspace,
  openAs,
}) => {
  const { owner, member } = workspace;
  const suffix = `${Date.now()}`.slice(-8);
  const projectName = `Lifecycle project ${suffix}`;
  const taskName = `Ship the release ${suffix}`;
  const description = `Release checklist ${suffix}`;
  const labelName = `e2e-label-${suffix}`;

  const page = await openAs(owner);
  const drawer = drawerOf(page);

  let projectId = '';
  let taskId = '';

  await test.step('create the project through the UI', async () => {
    await page.goto('/worklenz/projects');
    await page.getByRole('button', { name: /Create Project/ }).click();
    await page.getByRole('textbox', { name: 'Project name', exact: true }).fill(projectName);
    await page.getByRole('button', { name: 'Create', exact: true }).click();
    await expect(page).toHaveURL(/\/worklenz\/projects\/[0-9a-f-]{36}/);
    projectId = /\/projects\/([0-9a-f-]{36})/.exec(page.url())![1];
    await expect(page.getByRole('button', { name: 'Create task' }).first()).toBeVisible();

    const projects = await owner.api.listProjects();
    expect(projects.map((project) => project.name)).toContain(projectName);
  });

  await test.step('create a task and edit title, description, status, priority, assignee and label in the drawer', async () => {
    await page.getByRole('button', { name: 'Create task' }).first().click();
    await expect(drawer.getByRole('heading', { name: 'Untitled Task' })).toBeVisible();
    await expect.poll(() => new URL(page.url()).searchParams.get('task')).not.toBeNull();
    taskId = new URL(page.url()).searchParams.get('task')!;

    await renameInDrawer(page, 'Untitled Task', taskName);
    await setDescriptionInDrawer(page, description);

    // To Do -> Doing -> Done, each step through the status dropdown (no drag and drop).
    for (const status of ['To Do', 'In Progress', 'Done']) {
      await setDrawerStatus(page, status);
      await expect(drawer.locator('.task-drawer-status-select')).toContainText(status);
      await expect
        .poll(async () => (await owner.api.getTask(taskId, projectId)).statusName, { message: `status should be ${status}` })
        .toBe(status);
    }

    await setDrawerPriority(page, 'High');
    await assignInDrawer(page, member.name);
    await addLabelInDrawer(page, labelName);

    await expect
      .poll(async () => {
        const task = await owner.api.getTask(taskId, projectId);
        return {
          name: task.name,
          description: task.description,
          status: task.statusName,
          priority: task.priorityName,
          assignees: task.assignee_names.map((assignee) => assignee.name),
          labels: task.labels.map((label) => label.name),
        };
      })
      .toEqual({
        name: taskName,
        description: `<p>${description}</p>`,
        status: 'Done',
        priority: 'High',
        assignees: [member.name],
        labels: [labelName],
      });
  });

  await test.step('after a reload the List view shows the task and its drawer shows the saved values', async () => {
    await page.reload();
    const row = page.locator(`[data-task-id="${taskId}"]`);
    await expect(row).toBeVisible();
    await expect(row).toContainText(taskName);
    await expect(row).toContainText('Done');
    await expect(row).toContainText(labelName);

    // The task stays in the URL, so the drawer reopens after the reload; its backdrop covers the list.
    // Close it first, then open the row's own drawer.
    await drawer.locator('.ant-drawer-close').click();
    await expect(drawer).toHaveCount(0);

    await row.locator('[data-column-id="title"]').hover();
    await row.getByRole('button', { name: 'Open' }).click();
    await expect(drawer.getByRole('heading', { name: taskName })).toBeVisible();
    await expect(drawer.locator('.task-drawer-status-select')).toContainText('Done');
    await expect(drawer.getByText(description)).toBeVisible();
    // Details is collapsed on every task open: expand it so the Priority / Labels values are shown in full.
    await expandDetails(page);
    await expect(drawer.getByText('High', { exact: true })).toBeVisible();
    await expect(drawer.getByText(labelName)).toBeVisible();
  });

  await test.step('the task is shown in the Board view in the Done column', async () => {
    await page.goto(`/worklenz/projects/${projectId}?tab=board&pinned_tab=tasks-list`);
    const doneColumn = page.locator('.enhanced-kanban-group').filter({ hasText: 'Done' }).filter({ hasText: taskName });
    await expect(doneColumn).toHaveCount(1);
    await expect(doneColumn.locator('.enhanced-kanban-task-card', { hasText: taskName })).toBeVisible();
    // ...and in no other column.
    await expect(page.locator('.enhanced-kanban-task-card', { hasText: taskName })).toHaveCount(1);
  });

  await test.step('the API agrees (second read, new session cookie jar)', async () => {
    const task = await owner.api.getTask(taskId, projectId);
    expect(task.statusName).toBe('Done');
    expect(task.parent_task_id).toBeNull();
  });
});
