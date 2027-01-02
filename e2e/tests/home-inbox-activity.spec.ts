import type { Page } from '@playwright/test';
import { test, expect } from '../support/fixtures';
import { drawerOf } from '../support/ui';

/**
 * Home > Inbox "Activity" (TAS-259): task events reach the recipient's open tab live, a comment item
 * opens the task at that comment, and read and resolved state stays the same in a second tab.
 * Events are produced through the API, the recipient's side is driven through the UI.
 */
test('task events reach the Activity tab live and stay in step across tabs', async ({ workspace, openAs }) => {
  const { owner, member } = workspace;
  const projectId = owner.seedProjectId;
  const reader = (await member.api.session()).user as { id: string; team_member_id: string };
  await owner.api.must('POST', '/api/v1/project-members', {
    project_id: projectId,
    team_member_id: reader.team_member_id,
  });
  const taskId = await owner.api.createTask(projectId, 'Activity task', { status: 'To Do' });
  const blockerId = await owner.api.createTask(projectId, 'Blocker task', { status: 'To Do' });
  const statuses = await owner.api.statusIds(projectId);

  const move = (id: string, status: string) =>
    owner.api.must('PUT', `/api/v1/tasks/bulk/status?project=${projectId}`, {
      status_id: statuses[status],
      tasks: [id],
    });
  const comment = async (author: typeof owner, content: string, extra: Record<string, unknown> = {}) =>
    (
      await author.api.must<{ id: string }>('POST', '/api/v1/task-comments', {
        task_id: taskId,
        content,
        mentions: [],
        attachments: [],
        ...extra,
      })
    ).id;

  const page = await openAs(member);
  const secondTab = await page.context().newPage();
  const items = (tab: Page) => tab.getByTestId('inbox-activity-item');
  const item = (tab: Page, text: string) => items(tab).filter({ hasText: text });
  for (const tab of [page, secondTab]) {
    await tab.goto('/worklenz/home/inbox');
    await expect(tab.getByText('No task activity yet')).toBeVisible();
  }

  await owner.api.must('PUT', '/api/v1/tasks/bulk/members', {
    project_id: projectId,
    tasks: [taskId],
    members: [{ id: reader.team_member_id }],
  });
  await move(taskId, 'In Progress');
  await move(taskId, 'In Review');

  const mentionId = await comment(owner, `@${member.name} have a look`, {
    mentions: [{ team_member_id: reader.team_member_id, name: member.name }],
  });
  const assignedId = await comment(owner, 'Please check the totals', { assignee_id: reader.id });
  const questionId = await comment(member, 'Which totals?');
  await comment(owner, 'The monthly ones', { parent_comment_id: questionId });

  await owner.api.must('POST', '/api/v1/task-dependencies', {
    task_id: taskId,
    related_task_id: blockerId,
    dependency_type: 'blocked_by',
  });
  await move(blockerId, 'Done');
  await move(taskId, 'Done');

  const events = [
    'has assigned you to Activity task',
    'from To Do to In Progress',
    'from In Progress to In Review',
    'from In Review to Done',
    'mentioned you in a comment',
    'assigned you a comment on Activity task',
    'replied in a comment thread on Activity task',
    'Activity task is blocked by Blocker task',
    'Activity task is no longer blocked',
  ];
  const expectAllEvents = async (tab: Page) => {
    for (const event of events) await expect(item(tab, event), event).toHaveCount(1);
  };
  // The tab badge and the Home rail badge show how many items are unread.
  const expectUnread = async (tab: Page, count: number) => {
    await expect(items(tab).and(tab.locator('[data-unread="true"]'))).toHaveCount(count);
    await expect(tab.getByRole('button', { name: /^Activity/ })).toHaveText(`Activity${count || ''}`);
    await expect(tab.locator('.wl-nav-item', { hasText: 'Inbox' }).locator('.wl-nav-item__count')).toHaveText(
      String(count),
    );
  };

  // Live, without a reload, and again after one.
  await expectAllEvents(page);
  await page.reload();
  await expectAllEvents(page);
  const total = await items(page).count();
  await expectUnread(secondTab, total);

  // A comment item opens the task at its comment and becomes read in both tabs. So does the assigned
  // comment below it, as it is on screen too; the reply stays unread in its collapsed thread.
  await item(page, 'mentioned you').getByRole('button').first().click();
  const drawer = drawerOf(page);
  const target = drawer.locator(`#comment-${mentionId}`);
  await expect(target).toBeInViewport();
  await expect(target).toHaveClass(/is-highlighted/);
  await expectUnread(secondTab, total - 2);
  await expect(item(secondTab, 'assigned you a comment')).toHaveAttribute('data-unread', 'false');
  await expect(item(secondTab, 'replied in a comment thread')).toHaveAttribute('data-unread', 'true');
  await drawer.getByRole('button', { name: 'Close' }).first().click();
  await expect(drawer).toHaveCount(0);

  await item(page, 'mentioned you').getByRole('button', { name: 'Mark as unread' }).click();
  await expectUnread(secondTab, total - 1);
  await item(page, 'assigned you a comment').getByRole('button', { name: 'Mark as unread' }).click();
  await expectUnread(secondTab, total);

  // Resolving the assigned comment settles its item; reopening brings it back.
  const assigned = item(secondTab, 'assigned you a comment');
  await owner.api.must('PATCH', `/api/v1/task-comments/${assignedId}/resolve`);
  await expect(assigned).toContainText('Resolved');
  await expect(assigned).toHaveAttribute('data-unread', 'false');
  await expectUnread(secondTab, total - 1);
  await owner.api.must('PATCH', `/api/v1/task-comments/${assignedId}/reopen`);
  await expect(assigned).not.toContainText('Resolved');
  await expectUnread(secondTab, total);
});
