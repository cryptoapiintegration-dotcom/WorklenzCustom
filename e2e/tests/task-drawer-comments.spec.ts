import { test, expect } from '../support/fixtures';
import { detailsToggleOf, drawerOf, projectUrl, setDrawerStatus } from '../support/ui';

/**
 * Task drawer: Details section, comments with an @mention (post / edit / delete)
 * and the Activity Log tab. Everything is verified in the UI, after a reload and via the API.
 */
test('drawer accordion, mention comment lifecycle and activity log', async ({ workspace, openAs }) => {
  const { owner, member } = workspace;
  const projectId = owner.seedProjectId;
  const taskName = 'Drawer comments task';
  const taskId = await owner.api.createTask(projectId, taskName, { status: 'To Do' });

  const page = await openAs(owner);
  await page.goto(projectUrl(projectId, taskId));
  const drawer = drawerOf(page);
  await expect(drawer.getByRole('heading', { name: taskName })).toBeVisible();

  // --- Details section (collapsed on every task open, toggled by its own button) -------------
  const detailsToggle = detailsToggleOf(page);
  const priorityLabel = drawer.getByText('Priority', { exact: true });
  await expect(detailsToggle).toHaveAttribute('aria-expanded', 'false');
  await expect(priorityLabel).toBeHidden();
  await detailsToggle.click();
  await expect(detailsToggle).toHaveAttribute('aria-expanded', 'true');
  await expect(priorityLabel).toBeVisible();
  await detailsToggle.click();
  await expect(detailsToggle).toHaveAttribute('aria-expanded', 'false');
  await expect(priorityLabel).toBeHidden();

  // --- Post a comment mentioning the other team member ----------------------------------------
  const composer = drawer.locator('.rich-comment-editor-wrapper .ProseMirror[contenteditable="true"]').last();
  await composer.click();
  // The member list is fetched asynchronously; until it arrives the suggestion list is empty, so re-type
  // the trigger until the mention option appears (the editor only filters the options it already has).
  const mentionOption = page.getByRole('option', { name: member.name });
  await expect(async () => {
    await page.keyboard.press('Control+A');
    await page.keyboard.press('Backspace');
    await page.keyboard.type('Hello @E2E');
    await expect(mentionOption).toBeVisible({ timeout: 3_000 });
  }).toPass({ timeout: 30_000 });
  await mentionOption.click();
  await page.keyboard.type(' please review');
  await drawer.getByRole('button', { name: 'Comment', exact: true }).click();

  const bubble = drawer.locator('.comment-wrapper').filter({ hasText: 'please review' });
  await expect(bubble.locator('.mentions')).toContainText(`@${member.name}`);

  // API read-back: the comment is stored once and carries the mention of user B.
  type ApiComment = { id: string; content: string; is_edited?: boolean; is_deleted?: boolean; member_name?: string; mentions?: Array<{ user_name: string; user_email: string }> };
  const readComments = async () => (await owner.api.getComments(taskId)) as unknown as ApiComment[];
  await expect.poll(async () => (await readComments()).length).toBe(1);
  const [stored] = await readComments();
  expect(stored.member_name).toBe(owner.name);
  expect(stored.content).toContain('please review');
  expect(stored.mentions?.map((m) => m.user_email)).toEqual([member.email]);

  // Survives a reload.
  await page.reload();
  await expect(drawer.getByRole('heading', { name: taskName })).toBeVisible();
  await expect(bubble.locator('.mentions')).toContainText(`@${member.name}`);

  // --- Edit the comment ------------------------------------------------------------------------
  await bubble.hover();
  await bubble.getByRole('img', { name: 'edit' }).click();
  const editor = drawer.locator('.comment-edit-input .ProseMirror[contenteditable="true"]');
  await editor.click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type(' (edited by e2e)');
  await drawer.getByRole('button', { name: 'Save', exact: true }).click();

  const editedBubble = drawer.locator('.comment-wrapper').filter({ hasText: '(edited by e2e)' });
  await expect(drawer.locator('[id^="comment-"]').filter({ hasText: '(edited by e2e)' })).toContainText('(edited)');
  await expect(editedBubble.locator('.mentions')).toContainText(`@${member.name}`);
  await expect.poll(async () => (await readComments())[0]?.content).toContain('(edited by e2e)');
  expect((await readComments())[0].is_edited).toBe(true);

  await page.reload();
  await expect(drawer.getByRole('heading', { name: taskName })).toBeVisible();
  await expect(drawer.locator('.comment-wrapper').filter({ hasText: '(edited by e2e)' })).toBeVisible();

  // --- Activity log: a status change is listed with the actor's name ---------------------------
  await setDrawerStatus(page, 'Done');
  await expect.poll(async () => (await owner.api.getTask(taskId, projectId)).statusName).toBe('Done');
  await drawer.getByRole('tab', { name: 'Activity Log' }).click();
  const statusEntry = drawer.locator('ol.wl-activity li.wl-activity-row').filter({ hasText: 'updated the' }).filter({ hasText: 'status' });
  await expect(statusEntry).toContainText(owner.name);
  await expect(statusEntry).toContainText('To Do');
  await expect(statusEntry).toContainText('Done');

  const { logs } = await owner.api.getActivityLogs(taskId);
  const statusLog = logs.find((l) => l.attribute_type === 'status');
  expect(statusLog?.done_by?.name).toBe(owner.name);
  expect(statusLog?.previous).toBe('To Do');
  expect(statusLog?.current).toBe('Done');
  expect(logs.some((l) => l.attribute_type === 'comment' && l.log_type === 'create')).toBe(true);

  // Still listed after a reload.
  await page.reload();
  await expect(drawer.getByRole('heading', { name: taskName })).toBeVisible();
  await drawer.getByRole('tab', { name: 'Activity Log' }).click();
  await expect(drawer.locator('ol.wl-activity li.wl-activity-row').filter({ hasText: 'status' }).first()).toContainText(owner.name);

  // --- Delete the comment ----------------------------------------------------------------------
  await drawer.getByRole('tab', { name: 'Info' }).click();
  const target = drawer.locator('.comment-wrapper').filter({ hasText: '(edited by e2e)' });
  await target.hover();
  await target.getByRole('img', { name: 'delete' }).click();
  // Move the pointer away so the "Delete" tooltip does not cover the confirmation button.
  await page.mouse.move(5, 5);
  await expect(page.locator('.ant-tooltip-inner', { hasText: 'Delete' })).toBeHidden();
  await page.locator('.ant-popconfirm').getByRole('button', { name: 'Yes' }).click();
  await expect(drawer.getByText('This message was deleted')).toBeVisible();
  await expect.poll(async () => (await readComments())[0]?.is_deleted).toBe(true);

  await page.reload();
  await expect(drawer.getByRole('heading', { name: taskName })).toBeVisible();
  await expect(drawer.getByText('This message was deleted')).toBeVisible();
  await expect(drawer.getByText('please review')).toHaveCount(0);

  // --- Daily time limit: stopping a timer that would exceed 24 hours a day asks what to do ------
  // Manual entries count in full on their start date. Tomorrow is filled too, so that a run which
  // crosses midnight still hits the limit.
  await owner.api.must('POST', '/api/v1/task-time-log', {
    id: taskId,
    entries: [0, 1].map((days) => ({
      id: taskId,
      seconds_spent: 86_400,
      formatted_start: new Date(Date.now() + days * 86_400_000).toISOString(),
    })),
  });
  await drawer.getByRole('tab', { name: 'Time Log' }).click();
  const timeLog = drawer.getByRole('tabpanel', { name: 'Time Log' });
  const startTimer = timeLog.getByRole('button', { name: 'play-circle' });
  const stopTimer = timeLog.locator('button:has(span.nz-icon)');
  // The list row behind the drawer listens to the same timer, yet one dialog must be shown.
  const limitDialog = page.locator('.ant-modal-confirm').filter({ hasText: 'Daily Time Limit Exceeded' });

  await startTimer.click();
  // A timer stopped within its first second is dropped without a limit check.
  await expect(timeLog.getByText(/^\d+m \d+s$/)).toHaveText(/^0m ([2-9]|[1-5]\d)s$/);
  await stopTimer.click();
  await limitDialog.getByRole('button', { name: 'Keep Running' }).click();
  await expect(limitDialog).toHaveCount(0);
  await expect(stopTimer).toBeVisible();
  const readRunningTimers = () =>
    owner.api.must<Array<{ task_id: string }>>('GET', '/api/v1/task-time-log/running-timers');
  expect((await readRunningTimers()).map((timer) => timer.task_id)).toEqual([taskId]);

  await stopTimer.click();
  await limitDialog.getByRole('button', { name: 'Discard Timer' }).click();
  await expect(limitDialog).toHaveCount(0);
  await expect(startTimer).toBeVisible();
  await expect.poll(async () => (await readRunningTimers()).length).toBe(0);

  // The navbar popover can stop the same timer while the list row listens too: still one dialog.
  await startTimer.click();
  await expect(timeLog.getByText(/^\d+m \d+s$/)).toHaveText(/^0m ([2-9]|[1-5]\d)s$/);
  await page.goto(projectUrl(projectId));
  // The running timer in the list row shows that the row listens before the stop is sent.
  await expect(page.getByRole('button', { name: /^Time: (?!0m 0s$)/ })).toBeVisible();
  const runningTimersButton = page
    .locator('button.navbar-icon-hover')
    .filter({ has: page.locator('line[x1="10"][x2="14"]') });
  await runningTimersButton.click();
  await page.locator('.ant-dropdown:visible button:has(span.nz-icon)').click();
  await expect(limitDialog).toHaveCount(1);
  await limitDialog.getByRole('button', { name: 'Discard Timer' }).click();
  await expect(limitDialog).toHaveCount(0);
  await expect.poll(async () => (await readRunningTimers()).length).toBe(0);
});
