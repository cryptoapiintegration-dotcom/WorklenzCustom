import { test, expect } from '../support/fixtures';
import { drawerOf, projectUrl, setDrawerStatus } from '../support/ui';

/**
 * Task drawer: Details accordion, comments with an @mention (post / edit / delete)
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

  // --- Details accordion (collapse key "details") ---------------------------------------------
  const detailsHeader = drawer.locator('.ant-collapse-header').filter({ hasText: /^Details$/ });
  const priorityLabel = drawer.getByText('Priority', { exact: true });
  await expect(detailsHeader).toHaveAttribute('aria-expanded', 'true');
  await expect(priorityLabel).toBeVisible();
  await detailsHeader.click();
  await expect(detailsHeader).toHaveAttribute('aria-expanded', 'false');
  await expect(priorityLabel).toBeHidden();
  await detailsHeader.click();
  await expect(detailsHeader).toHaveAttribute('aria-expanded', 'true');
  await expect(priorityLabel).toBeVisible();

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
  const statusEntry = drawer.locator('.ant-timeline-item').filter({ hasText: 'updated the' }).filter({ hasText: 'status' });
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
  await expect(drawer.locator('.ant-timeline-item').filter({ hasText: 'status' }).first()).toContainText(owner.name);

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
});
