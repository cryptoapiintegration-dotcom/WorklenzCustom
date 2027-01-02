import type { Locator, Page } from '@playwright/test';
import { test, expect, type Actor, type Workspace } from '../support/fixtures';
import { queuedWebhookEvents, subscribeWebhook, taskUpdatedAt } from '../support/db';
import { drawerOf, expectFitsDrawer, leaveThread, openThread, projectUrl } from '../support/ui';

/** A task in the owner's project that the member can comment on. */
async function seedTask({ owner, member }: Workspace, name: string) {
  const projectId = owner.seedProjectId;
  const taskId = await owner.api.createTask(projectId, name, { status: 'To Do' });
  const { team_member_id } = (await member.api.session()).user as { team_member_id: string };
  await owner.api.must('POST', '/api/v1/project-members', { project_id: projectId, team_member_id });

  const comment = async (author: Actor, content: string, parentId?: string) =>
    (
      await author.api.must<{ id: string }>('POST', '/api/v1/task-comments', {
        task_id: taskId,
        content,
        mentions: [],
        attachments: [],
        parent_comment_id: parentId,
      })
    ).id;

  return { projectId, taskId, comment };
}

/** The response to marking the feed (`rootId` null) or one thread as read. */
function readResponse(page: Page, taskId: string, rootId: string | null) {
  return page.waitForResponse(
    (response) =>
      response.request().method() === 'POST' &&
      response.url().endsWith(`/task-comments/${taskId}/read`) &&
      response.request().postDataJSON().thread_root_id === rootId,
  );
}

const feedThread = (page: Page, rootId: string) => drawerOf(page).locator(`.comment-thread[data-thread-id="${rootId}"]`);

test('replies stay collapsed until the thread is opened, and reading them wakes no integration', async ({
  workspace,
  openAs,
}) => {
  const { owner, member } = workspace;
  const { projectId, taskId, comment } = await seedTask(workspace, 'Unread replies task');
  const events = await owner.api.must<Array<{ event: string }>>('GET', '/api/v1/webhooks/events');
  const webhookId = await subscribeWebhook(projectId, events.map(({ event }) => event));
  const rootId = await comment(member, 'Can you check the totals?');
  await comment(member, 'First answer', rootId);
  await comment(member, 'Second answer', rootId);

  const page = await openAs(owner);
  const feedRead = readResponse(page, taskId, null);
  await page.goto(projectUrl(projectId, taskId));
  const drawer = drawerOf(page);
  const pill = feedThread(page, rootId).locator('.wl-thread-pill');
  await expect(pill).toContainText('2 replies');
  await expect(pill).toContainText('2 new');
  await expect(drawer.getByText('First answer')).toHaveCount(0);
  // The first comment counts as read once it is on screen.
  await pill.evaluate((element) => element.scrollIntoView({ block: 'center' }));
  expect((await feedRead).ok()).toBe(true);

  // A reply that arrives now only raises the badge.
  await comment(member, 'A third answer', rootId);
  await expect(pill).toContainText('3 replies');
  await expect(pill).toContainText('3 new');
  await expect(drawer.getByTestId('comment-thread-view')).toHaveCount(0);
  await expect(drawer.getByText('A third answer')).toHaveCount(0);

  // The positive control for the outbox: the four comments are in it.
  await expect
    .poll(async () => (await queuedWebhookEvents(webhookId)).filter((type) => type === 'task.comment_created').length)
    .toBe(4);
  const updatedAt = await taskUpdatedAt(taskId);
  const queued = await queuedWebhookEvents(webhookId);

  const threadRead = readResponse(page, taskId, rootId);
  let view = await openThread(page, rootId);
  await expect(view.getByText('A third answer')).toBeVisible();
  expect((await threadRead).ok()).toBe(true);
  // The marks stay for as long as the visit does.
  await expect(view.getByTestId('new-divider')).toBeVisible();
  await expect(view.locator('.wl-unread-dot')).toHaveCount(3);

  await leaveThread(page);
  await expect(pill).toContainText('3 replies');
  await expect(pill).not.toContainText('new');

  await page.reload();
  await expect(pill).toContainText('3 replies');
  await expect(pill).not.toContainText('new');
  view = await openThread(page, rootId);
  await expect(view.getByText('A third answer')).toBeVisible();
  await expect(view.getByTestId('new-divider')).toHaveCount(0);
  await expect(view.locator('.wl-unread-dot')).toHaveCount(0);

  expect(await taskUpdatedAt(taskId)).toBe(updatedAt);
  expect(await queuedWebhookEvents(webhookId)).toEqual(queued);
});

test('Back and Escape return to the feed where it was left', async ({ workspace, openAs }) => {
  const { owner, member } = workspace;
  const { projectId, taskId, comment } = await seedTask(workspace, 'Return to feed task');
  for (let i = 1; i <= 6; i += 1) await comment(owner, `Earlier note ${i}`);
  const rootId = await comment(member, 'The question in the middle');
  await comment(member, 'An answer to it', rootId);
  for (let i = 1; i <= 6; i += 1) await comment(owner, `Later note ${i}`);

  const page = await openAs(owner);
  await page.goto(projectUrl(projectId, taskId));
  const drawer = drawerOf(page);
  const thread = feedThread(page, rootId);
  const pill = thread.locator('.wl-thread-pill');
  const view = drawer.getByTestId('comment-thread-view');
  const back = drawer.getByRole('button', { name: 'Back to comments' });
  const feedScroll = () => drawer.locator('.ant-drawer-body').evaluate((body) => Math.round(body.scrollTop));

  await expect(pill).toBeVisible();
  await expect(drawer.getByText('Later note 6')).toBeVisible();
  await pill.evaluate((element) => element.scrollIntoView({ block: 'center' }));
  const scrollTop = await feedScroll();
  expect(scrollTop).toBeGreaterThan(0);

  for (const leave of [() => page.keyboard.press('Escape'), () => back.click()]) {
    await pill.click();
    await expect(back).toBeFocused();
    await leave();
    await expect(view).toHaveCount(0);
    await expect(drawer).toBeVisible();
    await expect(pill).toBeFocused();
    await expect.poll(feedScroll).toBe(scrollTop);
  }

  // "Reply" opens the same view with the composer focused, and gets the focus back.
  const reply = thread.getByRole('button', { name: 'Reply', exact: true });
  await reply.click();
  await expect(view).toBeVisible();
  await expect(drawer.getByTestId('thread-composer').locator('.ProseMirror')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(view).toHaveCount(0);
  await expect(drawer).toBeVisible();
  await expect(reply).toBeFocused();
});

test('resolved and deleted threads are read-only and fit narrow screens', async ({ workspace, openAs }, testInfo) => {
  const { owner, member } = workspace;
  const { projectId, taskId, comment } = await seedTask(workspace, 'Read-only threads task');
  const resolvedId = await comment(member, 'A question that has been settled, with enough words to wrap on a phone');
  await comment(member, 'The answer that settled it', resolvedId);
  await owner.api.must('PATCH', `/api/v1/task-comments/${resolvedId}/resolve`);
  const deletedId = await comment(owner, 'A comment about to be deleted');
  await comment(member, 'A reply that outlives it', deletedId);
  await owner.api.must('DELETE', `/api/v1/task-comments/${deletedId}/${taskId}`);

  const page = await openAs(owner, { viewport: { width: 420, height: 800 } });
  await page.goto(projectUrl(projectId, taskId));
  const drawer = drawerOf(page);
  const notice = drawer.getByTestId('thread-notice');
  const composers = drawer.locator('[data-testid="thread-composer"], [data-testid="task-composer"]');

  const expectViewFits = async (view: Locator, label: string) => {
    await expectFitsDrawer(
      page,
      [
        view.getByRole('button', { name: 'Back to comments' }),
        view.locator('.wl-thread-root .wl-comment-header').first(),
        notice,
      ],
      label,
    );
    await page.screenshot({ path: testInfo.outputPath(`${label}.png`) });
  };

  for (const width of [420, 375, 320]) {
    await page.setViewportSize({ width, height: 800 });
    await expectFitsDrawer(page, [feedThread(page, resolvedId).locator('.wl-thread-pill')], `feed at ${width}px`);
    await page.screenshot({ path: testInfo.outputPath(`feed-${width}.png`) });

    let view = await openThread(page, resolvedId);
    await expect(notice).toContainText('This thread is resolved.');
    await expect(notice.getByRole('button', { name: 'Reopen' })).toBeVisible();
    await expect(composers).toBeHidden();
    await expectViewFits(view, `resolved-${width}`);
    await leaveThread(page);

    view = await openThread(page, deletedId);
    await expect(notice).toContainText('The first comment was deleted. This thread is read-only.');
    await expect(notice.getByRole('button')).toHaveCount(0);
    await expect(view.getByText('A reply that outlives it')).toBeVisible();
    await expect(composers).toBeHidden();
    await expectViewFits(view, `deleted-${width}`);
    await leaveThread(page);
  }

  const view = await openThread(page, resolvedId);
  await notice.getByRole('button', { name: 'Reopen' }).click();
  await expect(notice).toHaveCount(0);
  await expect(drawer.getByTestId('thread-composer')).toBeVisible();
  await expectFitsDrawer(page, [view.locator('.wl-thread-root .wl-comment-header').first()], 'reopened-320');
  await page.screenshot({ path: testInfo.outputPath('reopened-320.png') });
});

test('only the replies that were on screen are marked read', async ({ workspace, openAs }) => {
  const { owner, member } = workspace;
  const { projectId, taskId, comment } = await seedTask(workspace, 'Long unread thread task');
  const rootId = await comment(member, 'A long discussion starts here');
  for (let i = 1; i <= 20; i += 1) await comment(member, `Unread answer ${i}`, rootId);

  const page = await openAs(owner);
  const threadReads: string[] = [];
  page.on('request', (request) => {
    if (request.method() !== 'POST' || !request.url().endsWith(`/task-comments/${taskId}/read`)) return;
    if (request.postDataJSON().thread_root_id === rootId) threadReads.push(request.postDataJSON().read_until);
  });
  await page.goto(projectUrl(projectId, taskId));
  const drawer = drawerOf(page);
  const thread = feedThread(page, rootId);
  const pill = thread.locator('.wl-thread-pill');
  await expect(pill).toContainText('20 new');

  // "Reply" opens at the end: the first replies are never on screen.
  await thread.getByRole('button', { name: 'Reply', exact: true }).click();
  const view = drawer.getByTestId('comment-thread-view');
  await expect(view.getByText('Unread answer 20', { exact: true })).toBeInViewport();
  await expect(view.getByText('Unread answer 1', { exact: true })).not.toBeInViewport();
  // Longer than the debounce: nothing may go out.
  await page.waitForTimeout(1_500);
  await leaveThread(page);
  await expect(pill).toContainText('20 new');
  expect(threadReads).toEqual([]);
  await page.reload();
  await expect(pill).toContainText('20 new');

  // Reading from the first unread reply to the end marks them all.
  await openThread(page, rootId);
  const replies = view.locator('.wl-thread-replies');
  await expect(view.getByText('Unread answer 1', { exact: true })).toBeInViewport();
  await expect
    .poll(
      () =>
        replies.evaluate((list) => {
          list.scrollTop += list.clientHeight / 3;
          return list.scrollHeight - list.scrollTop - list.clientHeight;
        }),
      { intervals: [150], timeout: 30_000 },
    )
    .toBeLessThan(1);
  await leaveThread(page);
  await expect(pill).not.toContainText('new');
  await page.reload();
  await expect(pill).toContainText('20 replies');
  await expect(pill).not.toContainText('new');
});

test('a root seen only above its thread is read, and Escape closes the assignee picker first', async ({
  workspace,
  openAs,
}) => {
  const { owner, member } = workspace;
  const { projectId, taskId, comment } = await seedTask(workspace, 'Linked reply task');
  const rootId = await comment(member, 'The question behind the link');
  const replyId = await comment(member, 'The linked answer', rootId);

  const page = await openAs(owner);
  const rootRead = readResponse(page, taskId, null);
  // The link opens the thread at once: the feed is never on screen.
  await page.goto(`${projectUrl(projectId, taskId)}&comment=${replyId}`);
  const drawer = drawerOf(page);
  const view = drawer.getByTestId('comment-thread-view');
  await expect(view).toHaveAttribute('data-thread-id', rootId);
  expect((await rootRead).ok()).toBe(true);
  await page.reload();
  await leaveThread(page);
  await expect(feedThread(page, rootId).getByText('The question behind the link')).toBeVisible();
  await expect(feedThread(page, rootId).locator('.wl-unread-dot')).toHaveCount(0);

  await openThread(page, rootId);
  await view.locator('.wl-thread-root').getByRole('button', { name: 'Assign' }).click();
  const members = page.getByRole('listbox', { name: 'Assign' });
  await expect(members).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(members).toBeHidden();
  await expect(view).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(view).toHaveCount(0);
  await expect(drawer).toBeVisible();
});

/** How much of the element no scroll box or screen edge cuts off. */
const visibleHeight = (target: Locator) =>
  target.evaluate(
    (element) =>
      new Promise<number>((resolve) => {
        const observer = new IntersectionObserver(([entry]) => {
          observer.disconnect();
          resolve(entry.intersectionRect.height);
        });
        observer.observe(element);
      }),
  );

test('the pinned first comment stays readable while replying on a small phone', async ({ workspace, openAs }, testInfo) => {
  const { owner, member } = workspace;
  const { projectId, taskId, comment } = await seedTask(workspace, 'Phone reply task');
  const text = 'Could you check the totals in the quarterly report before it goes out to the client on Friday? '.repeat(3);
  const rootId = await comment(member, text);
  for (let i = 1; i <= 4; i += 1) await comment(member, `Detail ${i}`, rootId);

  const page = await openAs(owner, { viewport: { width: 375, height: 667 }, hasTouch: true, isMobile: true });
  await page.goto(projectUrl(projectId, taskId));
  const drawer = drawerOf(page);
  await feedThread(page, rootId).getByRole('button', { name: 'Reply', exact: true }).click();
  const view = drawer.getByTestId('comment-thread-view');
  const editor = drawer.getByTestId('thread-composer').locator('.ProseMirror');
  await expect(editor).toBeFocused();
  const body = view.locator('.wl-thread-root .wl-comment-body');

  for (const size of [{ width: 375, height: 667 }, { width: 320, height: 568 }]) {
    const label = `${size.width}x${size.height}`;
    await page.setViewportSize(size);
    await page.screenshot({ path: testInfo.outputPath(`replying-${label}.png`) });
    // Three lines of the first comment, and still room for the replies under it.
    await expect.poll(() => visibleHeight(body), { message: `root text at ${label}` }).toBeGreaterThanOrEqual(60);
    await expect
      .poll(() => visibleHeight(view.locator('.wl-thread-replies')), { message: `replies at ${label}` })
      .toBeGreaterThanOrEqual(40);
    await expect(editor).toBeInViewport();
  }
});

test('a reply many times taller than the list is read by scrolling through it', async ({ workspace, openAs }) => {
  const { owner, member } = workspace;
  const { projectId, taskId, comment } = await seedTask(workspace, 'Very long reply task');
  const rootId = await comment(member, 'Here is the full log');
  // A short reply ahead: the thread opens on it, with only the top of the long one below.
  await comment(member, 'The log follows', rootId);
  await comment(member, Array.from({ length: 300 }, (_, i) => `line ${i + 1}`).join('<br>'), rootId);
  for (let i = 1; i <= 6; i += 1) await comment(member, `After the log ${i}`, rootId);

  const page = await openAs(owner, { viewport: { width: 320, height: 568 }, hasTouch: true, isMobile: true });
  await page.goto(projectUrl(projectId, taskId));
  const pill = feedThread(page, rootId).locator('.wl-thread-pill');
  await expect(pill).toContainText('8 new');

  const view = await openThread(page, rootId);
  const replies = view.locator('.wl-thread-replies');
  // Past 20 lists, no 5% step of the reply ever covers half of the list.
  expect(
    await replies.evaluate((list) => list.querySelectorAll('li')[1].getBoundingClientRect().height / list.clientHeight),
  ).toBeGreaterThan(20);
  expect(await visibleHeight(replies.locator('li').nth(1))).toBeLessThan(
    await replies.evaluate((list) => list.clientHeight / 2),
  );
  // The short reply is read first: nothing else measures the long one while it is scrolled through.
  await page.waitForTimeout(1_500);
  await replies.evaluate(async (list) => {
    while (list.scrollHeight - list.scrollTop - list.clientHeight >= 1) {
      list.scrollTop += list.clientHeight / 3;
      await new Promise((resolve) => setTimeout(resolve, 60));
    }
  });
  await expect(view.getByText('After the log 6', { exact: true })).toBeInViewport();
  await leaveThread(page);
  await expect(pill).not.toContainText('new');
  await page.reload();
  await expect(pill).toContainText('8 replies');
  await expect(pill).not.toContainText('new');
});

test('Escape on the attachment confirmation closes only the confirmation', async ({ workspace, openAs }) => {
  const { owner, member } = workspace;
  const { projectId, taskId, comment } = await seedTask(workspace, 'Attachment in a thread task');
  const rootId = await comment(member, 'Where are the totals?');
  await comment(member, 'Coming up', rootId);

  const page = await openAs(owner);
  await page.goto(projectUrl(projectId, taskId));
  const drawer = drawerOf(page);
  const view = await openThread(page, rootId);
  const composer = drawer.getByTestId('thread-composer');
  await composer.locator('.ProseMirror').click();
  await page.keyboard.type('Here they are');
  await drawer
    .getByTestId('composer-file-input')
    .setInputFiles({ name: 'totals.txt', mimeType: 'text/plain', buffer: Buffer.from('totals') });
  await composer.getByRole('button', { name: 'Reply', exact: true }).click();

  const attachment = view.getByRole('button', { name: 'Preview attachment totals.txt' });
  await attachment.hover();
  await attachment.locator('button[title="Remove file"]').click();
  const confirmation = page.getByText('Are you sure you want to delete this attachment?');
  await expect(confirmation).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(confirmation).toBeHidden();
  await expect(view).toBeVisible();
  await expect(attachment).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(view).toHaveCount(0);
  await expect(drawer).toBeVisible();
});

test('a reply still sending when its thread is left does not bring that thread back', async ({ workspace, openAs }) => {
  const { owner, member } = workspace;
  const { projectId, taskId, comment } = await seedTask(workspace, 'Slow reply task');
  const firstId = await comment(member, 'The first question');
  const secondId = await comment(member, 'The second question');

  const page = await openAs(owner);
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route('**/api/v1/task-comments', async (route) => {
    if (route.request().method() === 'POST') await held;
    await route.continue();
  });
  await page.goto(projectUrl(projectId, taskId));
  const drawer = drawerOf(page);
  const view = drawer.getByTestId('comment-thread-view');
  const editor = drawer.getByTestId('thread-composer').locator('.ProseMirror');
  const replyTo = async (rootId: string) => {
    await feedThread(page, rootId).getByRole('button', { name: 'Reply', exact: true }).click();
    await expect(editor).toBeFocused();
  };

  await replyTo(firstId);
  await page.keyboard.type('For the first');
  const sent = page.waitForResponse(
    (response) => response.request().method() === 'POST' && response.url().endsWith('/api/v1/task-comments'),
  );
  await page.keyboard.press('ControlOrMeta+Enter');
  await leaveThread(page);
  await replyTo(secondId);
  await page.keyboard.type('This is meant for B, ');

  release();
  await sent;
  await expect(feedThread(page, firstId).locator('.wl-thread-pill')).toContainText('1 reply');
  await page.keyboard.type('and this sentence too.');
  await expect(view).toHaveAttribute('data-thread-id', secondId);
  await expect(editor).toHaveText('This is meant for B, and this sentence too.');
});

test('leaving a thread opened by a link does not put the focus on Resolve', async ({ workspace, openAs }) => {
  const { owner, member } = workspace;
  const { comment } = await seedTask(workspace, 'Focus after a link task');
  const rootId = await comment(member, 'The question behind the link');
  const replyId = await comment(member, 'The linked answer', rootId);

  const page = await openAs(owner);
  const drawer = drawerOf(page);
  const view = drawer.getByTestId('comment-thread-view');
  const back = drawer.getByRole('button', { name: 'Back to comments' });
  for (const leave of [() => back.press('Enter'), () => page.keyboard.press('Escape')]) {
    await page.goto(`/worklenz/c/${replyId}`);
    await expect(view).toHaveAttribute('data-thread-id', rootId);
    await expect(back).toBeFocused();
    await leave();
    await expect(view).toHaveCount(0);
    await expect(feedThread(page, rootId).locator('.wl-thread-pill')).toBeFocused();
    // One press of Space opens the thread again; it must not resolve it.
    await page.keyboard.press('Space');
    await expect(view).toHaveAttribute('data-thread-id', rootId);
    await expect(drawer.getByTestId('thread-notice')).toHaveCount(0);
  }
});

test('an image pasted while a thread is open is not attached to the task', async ({ workspace, openAs }) => {
  const { owner, member } = workspace;
  const { projectId, taskId, comment } = await seedTask(workspace, 'Paste in a thread task');
  const rootId = await comment(member, 'Where is the screenshot?');
  await comment(member, 'Coming up', rootId);

  const page = await openAs(owner);
  const uploads: string[] = [];
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url().includes('/api/v1/attachments')) uploads.push(request.url());
  });
  await page.goto(projectUrl(projectId, taskId));
  const paste = () =>
    page.evaluate(() => {
      const data = new DataTransfer();
      const png = atob(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhWpLzQAAAABJRU5ErkJggg==',
      );
      data.items.add(
        new File([Uint8Array.from(png, (char) => char.charCodeAt(0))], 'shot.png', { type: 'image/png' }),
      );
      document.activeElement!.dispatchEvent(
        new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
      );
    });

  await openThread(page, rootId);
  await expect(drawerOf(page).getByRole('button', { name: 'Back to comments' })).toBeFocused();
  await paste();
  await page.waitForTimeout(1500);
  expect(uploads).toHaveLength(0);
  await leaveThread(page);
  // The positive control: on the task itself the same paste uploads.
  await expect(feedThread(page, rootId).locator('.wl-thread-pill')).toBeVisible();
  await feedThread(page, rootId).locator('.wl-thread-pill').focus();
  await paste();
  await expect.poll(() => uploads.length).toBe(1);
});

test('an unsaved comment edit survives opening and leaving a thread', async ({ workspace, openAs }) => {
  const { owner, member } = workspace;
  const { projectId, taskId, comment } = await seedTask(workspace, 'Unsaved edit task');
  const otherId = await comment(member, 'A question to look at');
  await comment(member, 'Its answer', otherId);
  const ownId = await comment(owner, 'My note');

  const page = await openAs(owner);
  await page.goto(projectUrl(projectId, taskId));
  const drawer = drawerOf(page);
  const view = drawer.getByTestId('comment-thread-view');
  const back = drawer.getByRole('button', { name: 'Back to comments' });
  const startEdit = async (scope: Locator, text: string) => {
    const item = scope.locator('.comment-wrapper').filter({ hasText: text });
    await item.hover();
    await item.getByRole('img', { name: 'edit' }).click();
    const editor = scope.locator('.comment-edit-input .ProseMirror');
    await expect(editor).toBeFocused();
    await page.keyboard.press('Control+End');
    await page.keyboard.type(' and more');
    return editor;
  };

  const inFeed = await startEdit(feedThread(page, ownId), 'My note');
  await openThread(page, otherId);
  // Esc acts on what is on screen: it leaves the thread, not the edit behind it.
  await page.keyboard.press('Escape');
  await expect(view).toHaveCount(0);
  await expect(inFeed).toHaveText('My note and more');
  await openThread(page, otherId);
  await leaveThread(page);
  await expect(inFeed).toHaveText('My note and more');

  await comment(owner, 'My reply', otherId);
  await expect(feedThread(page, otherId).locator('.wl-thread-pill')).toContainText('2 replies');
  await openThread(page, otherId);
  const inThread = await startEdit(view, 'My reply');
  await back.click();
  await openThread(page, otherId);
  await expect(inThread).toHaveText('My reply and more');
  // The editor that came back did not take the focus from the view.
  await expect(back).toBeFocused();
  await inThread.click();
  await page.keyboard.press('Escape');
  await expect(inThread).toHaveCount(0);
  await expect(view).toBeVisible();
});
