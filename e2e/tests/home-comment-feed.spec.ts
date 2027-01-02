import { test, expect } from '../support/fixtures';
import { drawerOf, openThread } from '../support/ui';

/**
 * Home "Comments for me": badges, a threaded reply, one-click resolve and the jump to a comment
 * inside a resolved thread (TAS-165). Comments are prepared through the API, the feed is driven
 * through the UI.
 */
test('comment feed badges, reply, resolve and jump to the comment', async ({ workspace, openAs }) => {
  const { owner, member } = workspace;
  const projectId = owner.seedProjectId;
  const taskName = 'Comment feed task';
  const taskId = await owner.api.createTask(projectId, taskName, { status: 'To Do' });

  // The reader is the member, as they are known in the owner's team.
  const reader = (await member.api.session()).user as { id: string; team_member_id: string };
  await owner.api.must('POST', '/api/v1/project-members', {
    project_id: projectId,
    team_member_id: reader.team_member_id,
  });

  const comment = async (content: string, extra: Record<string, unknown> = {}) =>
    (
      await owner.api.must<{ id: string }>('POST', '/api/v1/task-comments', {
        task_id: taskId,
        content,
        mentions: [],
        attachments: [],
        ...extra,
      })
    ).id;
  const mention = { mentions: [{ team_member_id: reader.team_member_id, name: member.name }] };

  await comment('Please check the totals', { assignee_id: reader.id });
  const mentionId = await comment(`@${member.name} have a look`, mention);
  await comment(`@${member.name} own this one`, { ...mention, assignee_id: reader.id });
  const oldRootId = await comment('An old question');
  const oldReplyId = await comment(`@${member.name} answered back then`, { ...mention, parent_comment_id: oldRootId });
  await owner.api.must('PATCH', `/api/v1/task-comments/${oldRootId}/resolve`);

  const page = await openAs(member);
  await page.goto('/worklenz/home');
  await page.getByRole('button', { name: 'Add widget' }).click();
  await page.getByRole('button', { name: 'Add Comments for me' }).click();
  await page.keyboard.press('Escape');

  const widget = page.locator('[data-home-widget-id="mentions"]');
  const rows = widget.locator('.home-comment-item');
  const row = (text: string) => rows.filter({ hasText: text });
  const badges = (text: string) => row(text).locator('.ant-tag');
  const drawer = drawerOf(page);
  const closeDrawer = async () => {
    await drawer.getByRole('button', { name: 'Close' }).first().click();
    await expect(drawer).toHaveCount(0);
  };
  const highlighted = async (commentId: string) => {
    const target = drawer.locator(`#comment-${commentId}`);
    await expect(target).toBeInViewport();
    await expect(target).toHaveClass(/is-highlighted/);
  };

  // Each comment once, with the badges that apply to it.
  await expect(rows).toHaveCount(4);
  await expect(badges('check the totals')).toHaveText(['Assigned']);
  await expect(badges('have a look')).toHaveText(['Mention']);
  await expect(badges('own this one')).toHaveText(['Assigned', 'Mention']);

  // A reply inside a resolved thread: the drawer opens the thread view and highlights it.
  await row('answered back then').locator('.home-widget-row').click();
  await expect(drawer.getByTestId('comment-thread-view')).toHaveAttribute('data-thread-id', oldRootId);
  await highlighted(oldReplyId);
  await closeDrawer();

  // Reply from the feed goes into the thread of that comment.
  await row('have a look').getByRole('button', { name: `Reply to ${owner.name}` }).click();
  await row('have a look').getByRole('textbox').press('End');
  await page.keyboard.type('Looking now');
  await row('have a look').getByRole('button', { name: 'Reply', exact: true }).click();
  await expect
    .poll(async () => {
      const comments = (await owner.api.getComments(taskId)) as unknown as Array<{
        content: string;
        parent_comment_id: string | null;
      }>;
      return comments.find(item => item.content.includes('Looking now'))?.parent_comment_id;
    })
    .toBe(mentionId);

  await row('have a look').locator('.home-widget-row').click();
  await highlighted(mentionId);
  await expect(drawer.getByText('Looking now')).toHaveCount(0);
  const view = await openThread(page, mentionId);
  await expect(view.getByText('Looking now')).toBeVisible();
  await closeDrawer();

  // Resolve in one click: the comment leaves "Assigned to me" and stays a mention.
  await widget.getByRole('radio', { name: 'Assigned to me (2)' }).click();
  await expect(rows).toHaveCount(2);
  await row('own this one').getByRole('button', { name: /^Resolve/ }).click();
  await expect(rows).toHaveCount(1);
  await expect(widget.getByRole('radio', { name: 'Assigned to me (1)' })).toBeVisible();

  await widget.getByRole('radio', { name: 'Mentions' }).click();
  await expect(badges('own this one')).toHaveText(['Mention']);
  await row('own this one').locator('.home-widget-row').click();
  const resolved = drawer.getByTestId('comment-item').filter({ hasText: 'own this one' });
  await expect(resolved).toHaveClass(/is-resolved/);
  await expect(resolved).toContainText(`Resolved by ${member.name}`);
  await expect(resolved.locator('.comment-wrapper').filter({ hasText: 'own this one' })).toBeVisible();

  // Phone width with the longest labels (Polish): every filter option stays inside the card.
  await closeDrawer();
  await page.evaluate(() => localStorage.setItem('i18nextLng', 'pl'));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await expect(widget.getByRole('radio', { name: 'Przypisane do mnie (1)' })).toBeVisible();
  await expect
    .poll(() => widget.getByRole('radiogroup').evaluate(group => group.scrollWidth - group.clientWidth))
    .toBe(0);
});
