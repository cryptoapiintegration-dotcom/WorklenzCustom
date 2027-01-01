import { test, expect } from '../support/fixtures';
import {
  addLabelInDrawer,
  assignInDrawer,
  drawerOf,
  expandDetails,
  expectNoHorizontalOverflow,
  projectUrl,
  reloadInTheme,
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

  await test.step('a description edit made in Markdown mode is saved', async () => {
    await drawer.getByText(description).click();
    const editor = drawer.locator('.description-editor-active');
    await editor.getByRole('button', { name: 'Markdown' }).click();
    await editor.getByRole('textbox', { name: 'Description' }).fill(`${description}\n\nAdded in **Markdown** mode`);
    await editor.locator('.description-editor-save-btn').click();

    await expect
      .poll(async () => (await owner.api.getTask(taskId, projectId)).description)
      .toContain('Added in <strong>Markdown</strong> mode');
    await expect(drawer.locator('.description-content')).toContainText('Added in Markdown mode');
  });

  await test.step('the task is shown in the Board view in the Done column', async () => {
    await page.goto(`/worklenz/projects/${projectId}?tab=board&pinned_tab=tasks-list`);
    const doneColumn = page.locator('.enhanced-kanban-group').filter({ hasText: 'Done' }).filter({ hasText: taskName });
    await expect(doneColumn).toHaveCount(1);
    await expect(doneColumn.locator('.enhanced-kanban-task-card', { hasText: taskName })).toBeVisible();
    // ...and in no other column.
    await expect(page.locator('.enhanced-kanban-task-card', { hasText: taskName })).toHaveCount(1);

    // Columns read left to right in workflow order; Blocked is hidden until asked for.
    const headers = page.locator('.enhanced-kanban-group .text-sm.font-semibold');
    // Headers read "Name (count)".
    const columnNames = async () => (await headers.allInnerTexts()).map((text) => text.replace(/\s*\(\d+\)\s*$/, ''));
    const workflow = ['Backlog', 'To Do', 'In Progress', 'In Review', 'QA', 'Done'];
    const withBlocked = ['Backlog', 'To Do', 'In Progress', 'In Review', 'QA', 'Blocked', 'Done'];
    await expect.poll(columnNames).toEqual(workflow);

    const showBlocked = page.getByRole('checkbox', { name: 'Show Blocked (0)' });
    await showBlocked.check();
    await expect.poll(columnNames).toEqual(withBlocked);
    await page.reload();
    await expect(showBlocked).toBeChecked();
    await expect.poll(columnNames).toEqual(withBlocked);
    await showBlocked.uncheck();
    await expect.poll(columnNames).toEqual(workflow);

    // Dragging the card to another column changes its status; drag it back to leave the task Done.
    const column = (name: string) =>
      page
        .locator('.enhanced-kanban-group')
        .filter({ has: page.locator('.text-sm.font-semibold', { hasText: new RegExp(`^${name} \\(`) }) });
    for (const status of ['QA', 'Done']) {
      const card = page.locator('.enhanced-kanban-task-card', { hasText: taskName });
      // Not `dragTo`: the first dragover swaps the empty column's placeholder for the drop indicator, and a
      // single-move drag can release during that swap and lose the drop. Release only once the swap is done.
      const zone = column(status).locator('.enhanced-kanban-group-tasks');
      await card.hover();
      const from = (await card.boundingBox())!;
      await page.mouse.down();
      // Start the drag on the card at once: reaching the column may scroll the board, and after a scroll
      // with the button held Chromium looks for the card where it no longer is, so no drag starts.
      await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2 + 10, { steps: 2 });
      await zone.hover({ position: { x: 60, y: 30 } });
      await zone.hover({ position: { x: 60, y: 35 } });
      await expect(column(status).locator('.empty-drop-zone')).toHaveCount(0);
      await zone.hover({ position: { x: 60, y: 40 } });
      await page.mouse.up();
      await expect(column(status).locator('.enhanced-kanban-task-card', { hasText: taskName })).toBeVisible();
      await expect
        .poll(async () => (await owner.api.getTask(taskId, projectId)).statusName, { message: `status should be ${status}` })
        .toBe(status);
    }
  });

  await test.step('Board columns stay side by side in both themes and on a phone', async () => {
    const headers = page.locator('.enhanced-kanban-group-header');
    for (const { theme, width, height } of [
      { theme: 'light', width: 1280, height: 800 },
      { theme: 'dark', width: 1280, height: 800 },
      { theme: 'dark', width: 375, height: 812 },
      { theme: 'light', width: 375, height: 812 },
    ] as const) {
      const label = `${theme} at ${width}px`;
      await page.setViewportSize({ width, height });
      await reloadInTheme(page, theme);
      await expect(headers).toHaveText(['Backlog', 'To Do', 'In Progress', 'In Review', 'QA', 'Done'].map(
        (name) => new RegExp(`^${name} \\(\\d+\\)`),
      ));
      // Retried: the columns animate into place.
      await expect(async () => {
        const boxes = await Promise.all((await headers.all()).map(async (header) => (await header.boundingBox())!));
        for (let i = 1; i < boxes.length; i++) {
          expect(boxes[i].x, `${label}: column ${i + 1} starts after column ${i} ends`).toBeGreaterThanOrEqual(
            boxes[i - 1].x + boxes[i - 1].width,
          );
          expect(boxes[i].y, `${label}: column ${i + 1} is in the same row`).toBeCloseTo(boxes[0].y, 0);
        }
        await expectNoHorizontalOverflow(page, `Board, ${label}`);
      }).toPass({ timeout: 20_000 });
    }
    await page.setViewportSize({ width: 1280, height: 800 });
  });

  await test.step('the API agrees (second read, new session cookie jar)', async () => {
    const task = await owner.api.getTask(taskId, projectId);
    expect(task.statusName).toBe('Done');
    expect(task.parent_task_id).toBeNull();
  });

  await test.step('editing a formula column shows its stored operands and saves new ones', async () => {
    // A formula column cannot be created in the UI, only edited, so it is seeded through the API.
    const createColumn = (key: string, name: string, fieldType: string, configuration: Record<string, string> = {}) =>
      owner.api.must('POST', '/api/v1/custom-columns', {
        project_id: projectId,
        name,
        key,
        field_type: fieldType,
        width: 150,
        is_visible: true,
        configuration: { field_title: name, field_type: fieldType, ...configuration },
      });
    // Three columns in total: plans without Business access allow no more custom fields.
    for (const name of ['Hours', 'Rate']) {
      await createColumn(`e2e-${name.toLowerCase()}`, name, 'number', { number_type: 'unformatted' });
    }
    await createColumn('e2e-total', 'Total', 'formula', {
      expression: 'multiply',
      first_numeric_column_key: 'e2e-hours',
      second_numeric_column_key: 'e2e-rate',
    });

    await page.goto(projectUrl(projectId));
    const modal = page.locator('.ant-modal').filter({ hasText: 'Edit field' });
    const operand = (label: string) => modal.locator('.ant-form-item').filter({ hasText: label });
    const openColumnSettings = () =>
      page.getByTitle('Total', { exact: true }).locator('..').getByRole('img', { name: 'setting' }).click();

    await openColumnSettings();
    await expect(operand('First Column').locator('.ant-select-selection-item')).toHaveText('Hours');
    await expect(operand('Second Column').locator('.ant-select-selection-item')).toHaveText('Rate');
    // Swap the operands.
    for (const [label, name] of [['First Column', 'Rate'], ['Second Column', 'Hours']]) {
      await operand(label).locator('.ant-select').click();
      await page.locator(`.ant-select-dropdown:visible .ant-select-item-option[title="${name}"]`).click();
      // Both selects offer the same names: a dropdown that is still closing would take the next click.
      await expect(page.locator('.ant-select-dropdown:visible')).toHaveCount(0);
    }
    await modal.getByRole('button', { name: 'Update', exact: true }).click();
    await expect(modal).toBeHidden();

    type ApiColumn = { key: string; custom_column_obj: { firstNumericColumnKey?: string; secondNumericColumnKey?: string } };
    await expect
      .poll(async () => {
        const columns = await owner.api.must<ApiColumn[]>('GET', `/api/v1/custom-columns/project/${projectId}/columns`);
        const total = columns.find((column) => column.key === 'e2e-total')!.custom_column_obj;
        return [total.firstNumericColumnKey, total.secondNumericColumnKey];
      })
      .toEqual(['e2e-rate', 'e2e-hours']);

    await openColumnSettings();
    await expect(operand('First Column').locator('.ant-select-selection-item')).toHaveText('Rate');
    await expect(operand('Second Column').locator('.ant-select-selection-item')).toHaveText('Hours');
  });
});
