import type { Locator, Page } from '@playwright/test';
import { test, expect, type Actor, type Workspace } from '../support/fixtures';
import { APP_URL } from '../support/env';
import {
  detailsToggleOf,
  drawerOf,
  expectColorEmojiFont,
  expectFitsDrawer,
  leaveThread,
  openThread,
  projectUrl,
  setDrawerStatus,
} from '../support/ui';

const softly = expect.configure({ soft: true });

/** Everything that makes a section chevron look the way it does: glyph, size, colour, rotation and placement. */
function chevronOf(header: Locator) {
  return header.evaluate((element) => {
    const icon = element.querySelector('.anticon svg')!;
    const box = icon.getBoundingClientRect();
    // Measured from the drawer body: the drawer animates its width, so page coordinates from two reads can differ.
    const drawerLeft = element.closest('.ant-drawer-body')!.getBoundingClientRect().left;
    // The title text, not its element: the element is a line box in one header and an inline box in the other.
    const range = document.createRange();
    range.selectNodeContents(element.querySelector('.ant-typography')!);
    const title = range.getBoundingClientRect();
    const style = getComputedStyle(icon);
    const round = (value: number) => Math.round(value * 2) / 2;
    return {
      glyph: icon.getAttribute('data-icon'),
      width: round(box.width),
      height: round(box.height),
      color: style.color,
      rotation: style.transform,
      transition: style.transitionDuration,
      left: round(box.left - drawerLeft),
      gapToTitle: round(title.left - box.right),
      offsetFromTitleCentre: round(box.top + box.height / 2 - (title.top + title.height / 2)),
    };
  });
}

/** The Details chevron must be indistinguishable from the Collapse chevrons of the neighbouring sections. */
async function expectDetailsChevronLikeOtherSections(drawer: Locator, theme: 'light' | 'dark') {
  const header = (title: string) => drawer.locator('.ant-collapse-header').filter({ hasText: title });
  // Checklists is collapsed and Description is expanded when a task without checklists opens.
  const collapsed = await chevronOf(header('Checklists'));
  const expanded = await chevronOf(header('Description'));
  expect(collapsed.rotation).not.toBe(expanded.rotation);
  const details = drawer.getByRole('button', { name: 'Details', exact: true });

  await softly.poll(() => chevronOf(details), { message: `${theme}: collapsed Details chevron`, timeout: 3_000 }).toEqual(collapsed);
  await details.click();
  await softly.poll(() => chevronOf(details), { message: `${theme}: expanded Details chevron`, timeout: 3_000 }).toEqual(expanded);
  await details.click();
}

/** Activity Log rows: 6px of vertical padding, 30px single-line height, one unbroken rail. */
async function expectActivityRowSpacing(rows: Locator) {
  const geometry = await rows.evaluateAll((items) =>
    items.map((row) => {
      const style = getComputedStyle(row);
      const before = getComputedStyle(row, '::before');
      const after = getComputedStyle(row, '::after');
      const box = row.getBoundingClientRect();
      const avatar = row.querySelector('.wl-activity-rail')!.getBoundingClientRect();
      return {
        top: box.top,
        bottom: box.bottom,
        height: box.height,
        textHeight: row.querySelector('.wl-activity-text')!.getBoundingClientRect().height,
        padding: `${style.paddingTop} ${style.paddingBottom}`,
        avatarTop: avatar.top - box.top,
        avatarBottom: avatar.bottom - box.top,
        railAbove: before.content === 'none' ? null : { top: parseFloat(before.top), height: parseFloat(before.height) },
        railBelow: after.content === 'none' ? null : { top: parseFloat(after.top), bottom: parseFloat(after.bottom) },
      };
    }),
  );
  expect(geometry.length).toBeGreaterThan(2);

  geometry.forEach((row, index) => {
    softly(row.padding, `row ${index} padding`).toBe('6px 6px');
    softly(row.height, `row ${index} height`).toBeCloseTo(Math.max(30, row.textHeight + 12), 0);
    // The rail stops 2px short of the avatar on both sides and reaches both edges of the row.
    if (index > 0) softly(row.railAbove, `row ${index} rail above`).toEqual({ top: 0, height: row.avatarTop - 2 });
    else expect(row.railAbove).toBeNull();
    if (index < geometry.length - 1) {
      softly(row.railBelow, `row ${index} rail below`).toEqual({ top: row.avatarBottom + 2, bottom: 0 });
      softly(geometry[index + 1].top - row.bottom, `rows ${index} and ${index + 1} are flush`).toBeCloseTo(0, 1);
    } else expect(row.railBelow).toBeNull();
  });
}

/**
 * Task drawer: Details section (including its chevron in both themes), comments with an @mention
 * (post / edit / delete) and the Activity Log tab (including row spacing and the rail). Behaviour is
 * verified in the UI, after a reload and via the API.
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

  // --- The Details chevron matches the other sections (light here, dark after the next reload) --
  await expectDetailsChevronLikeOtherSections(drawer, 'light');
  // The narrowest phones must keep the same chevron column.
  await page.setViewportSize({ width: 360, height: 800 });
  const chevronLeft = async (header: Locator) => (await chevronOf(header)).left;
  const sectionLeft = await chevronLeft(drawer.locator('.ant-collapse-header').filter({ hasText: 'Checklists' }));
  await softly.poll(() => chevronLeft(detailsToggle), { message: 'Details chevron column at 360px', timeout: 3_000 }).toBe(sectionLeft);
  await page.setViewportSize({ width: 1280, height: 800 });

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

  // Survives a reload. The reload also switches to the dark theme for the second chevron check.
  await page.evaluate(() => window.localStorage.setItem('theme', 'dark'));
  await page.reload();
  await expect(drawer.getByRole('heading', { name: taskName })).toBeVisible();
  await expect(bubble.locator('.mentions')).toContainText(`@${member.name}`);
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expectDetailsChevronLikeOtherSections(drawer, 'dark');
  // The rest of the scenario runs in the light theme again after the next reload.
  await page.evaluate(() => window.localStorage.setItem('theme', 'light'));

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
  await expectActivityRowSpacing(drawer.locator('ol.wl-activity > li.wl-activity-row'));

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
  // A click while the dialog is still zooming in misses its button.
  await expect(limitDialog).not.toHaveClass(/ant-zoom/);
  await limitDialog.getByRole('button', { name: 'Keep Running' }).click();
  await expect(limitDialog).toHaveCount(0);
  await expect(stopTimer).toBeVisible();
  const readRunningTimers = () =>
    owner.api.must<Array<{ task_id: string }>>('GET', '/api/v1/task-time-log/running-timers');
  expect((await readRunningTimers()).map((timer) => timer.task_id)).toEqual([taskId]);

  await stopTimer.click();
  await expect(limitDialog).not.toHaveClass(/ant-zoom/);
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
  await expect(limitDialog).not.toHaveClass(/ant-zoom/);
  await limitDialog.getByRole('button', { name: 'Discard Timer' }).click();
  await expect(limitDialog).toHaveCount(0);
  await expect.poll(async () => (await readRunningTimers()).length).toBe(0);
});

const TASK_NAME = 'Hover bar task';

/** A task with a comment of each kind the hover bar belongs to, opened by the owner. */
async function openHoverBarTask({ owner, member }: Workspace, openAs: (actor: Actor) => Promise<Page>, theme = 'light') {
  const projectId = owner.seedProjectId;
  const taskId = await owner.api.createTask(projectId, TASK_NAME, { status: 'To Do' });
  const author = (await member.api.session()).user as { team_member_id: string };
  await owner.api.must('POST', '/api/v1/project-members', { project_id: projectId, team_member_id: author.team_member_id });

  const comment = async (actor: typeof owner, content: string, extra: Record<string, unknown> = {}) =>
    (
      await actor.api.must<{ id: string }>('POST', '/api/v1/task-comments', {
        task_id: taskId,
        content,
        mentions: [],
        attachments: [],
        ...extra,
      })
    ).id;
  const otherId = await comment(member, 'A much longer comment of another user that fills the whole width of its bubble and wraps to a second line.');
  const replyId = await comment(owner, 're', { parent_comment_id: otherId });
  const assignedId = await comment(member, 'do', { assignee_id: owner.userId });
  const cardReplyId = await comment(member, 'up', { parent_comment_id: assignedId });
  const resolvedId = await comment(member, 'go', { assignee_id: owner.userId });
  await owner.api.must('PATCH', `/api/v1/task-comments/${resolvedId}/resolve`);
  const ownId = await comment(owner, 'ok');

  const page = await openAs(owner);
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: APP_URL });
  await page.addInitScript((value) => window.localStorage.setItem('theme', value), theme);
  await page.goto(projectUrl(projectId, taskId));
  const drawer = drawerOf(page);
  await expect(drawer.getByRole('heading', { name: TASK_NAME })).toBeVisible();
  return { page, drawer, otherId, replyId, assignedId, cardReplyId, resolvedId, ownId };
}

/**
 * The floating bar of a comment (reactions, copy link, edit, delete) is reached with the real pointer:
 * from the text, up across the gap under the bar, along it and into the button (TAS-240).
 * `click()` and `hover()` on the bar itself would teleport over the gap and hide the defect.
 */
test('comment hover bar stays reachable for the pointer', async ({ workspace, openAs }) => {
  const { page, drawer, otherId, replyId, assignedId, cardReplyId, ownId } = await openHoverBarTask(workspace, openAs);

  for (const [rootId, replyOfRoot] of [
    [otherId, replyId],
    [assignedId, cardReplyId],
  ]) {
    await openThread(page, rootId);
    await copyLinkThroughBar(page, drawer, replyOfRoot, 'light');
    await leaveThread(page);
  }
  for (const id of [ownId, otherId, assignedId]) {
    await copyLinkThroughBar(page, drawer, id, 'light');
  }
  // A short comment in a bubble and in an assigned card takes a reaction.
  for (const id of [ownId, assignedId]) {
    await reactThroughBar(page, drawer, id);
  }

  const card = commentOf(drawer, assignedId);

  // The delete confirmation keeps the bar pinned and is not covered by the tooltip of its button.
  const own = commentOf(drawer, ownId);
  await movePointerToBar(page, own.wrapper, own.bar, own.bar.getByRole('button', { name: 'delete' }));
  await clickUnderPointer(page);
  const confirm = page.locator('.ant-popconfirm');
  const no = await boxOf(confirm.getByRole('button', { name: 'No' }));
  await page.mouse.move(no.x + no.width / 2, no.y + no.height / 2, { steps: 10 });
  // Another bar appears only after its show delay, which is longer than the hide delay of the pinned one.
  await movePointerToBar(page, card.wrapper, card.bar, card.bar.locator('.comment-copy-link-btn'));
  await expect(own.bar).toBeVisible();
  await confirm.getByRole('button', { name: 'No' }).click({ timeout: 5_000 });
  await expect(confirm).toBeHidden();
  await expect(own.bar).toBeHidden();

  // A mouse click leaves no focus behind that would hold the bar open; keyboard focus does hold it.
  const ownCopy = own.bar.locator('.comment-copy-link-btn');
  await movePointerToBar(page, own.wrapper, own.bar, ownCopy);
  await clickUnderPointer(page);
  await movePointerToBar(page, card.wrapper, card.bar, card.bar.locator('.comment-copy-link-btn'));
  await expect(own.bar).toBeHidden();
  await movePointerToBar(page, own.wrapper, own.bar, ownCopy);
  await ownCopy.focus();
  await movePointerToBar(page, card.wrapper, card.bar, card.bar.locator('.comment-copy-link-btn'));
  await expect(own.bar).toBeVisible();
});

// The pointer geometry does not depend on the theme: the dark one repeats only the short comment.
test('comment hover bar takes a reaction and copy link in the dark theme', async ({ workspace, openAs }) => {
  const { page, drawer, ownId } = await openHoverBarTask(workspace, openAs, 'dark');

  await copyLinkThroughBar(page, drawer, ownId, 'dark');
  await reactThroughBar(page, drawer, ownId);
});

/** A comment has no hover area around it: what lies between the comment and its bar must not take it. */
test('the hover bar of a comment is reached on the slow way', async ({ workspace, openAs }) => {
  const { page, drawer, otherId, assignedId, cardReplyId, resolvedId } = await openHoverBarTask(workspace, openAs);

  // On the slow way to its bar the pointer is outside both the comment and the bar for longer than the hide delay.
  const slowWays = [
    [assignedId, 'diagonal'],
    [assignedId, 'up then across'],
    [resolvedId, 'diagonal'],
    [resolvedId, 'up then across'],
  ] as const;
  for (const [id, route] of slowWays) {
    const { bar, wrapper } = commentOf(drawer, id);
    const copy = bar.locator('.comment-copy-link-btn');
    await walkToBarSlowly(page, wrapper, bar, route);
    const button = await boxOf(copy);
    await page.mouse.move(button.x + button.width / 2, button.y + button.height / 2, { steps: 10 });
    await page.evaluate(() => navigator.clipboard.writeText(''));
    await clickUnderPointer(page);
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(`${APP_URL}/worklenz/c/${id}`);
  }

  // The strip above a comment stops holding the bar once the pointer goes higher than the bar or clicks there.
  const card = commentOf(drawer, assignedId);
  const rest = await walkToBarSlowly(page, card.wrapper, card.bar, 'up then across');
  await page.mouse.move(rest.x, rest.y);
  await expect(card.bar).toBeVisible();
  await page.mouse.move(rest.x, rest.y - (await boxOf(card.bar)).height, { steps: 5 });
  await expect(card.bar).toBeHidden();
  await walkToBarSlowly(page, card.wrapper, card.bar, 'up then across');
  // The pill of the thread above lies in that strip: the press lands beside it.
  const pill = await boxOf(drawer.locator(`.comment-thread[data-thread-id="${otherId}"] .wl-thread-pill`));
  await page.mouse.move(pill.x + pill.width + 24, rest.y);
  await expect(card.bar).toBeVisible();
  await clickUnderPointer(page);
  await expect(card.bar).toBeHidden();

  // The bar of the first reply stays inside the thread's list and leaves the pinned root's buttons clickable.
  const view = await openThread(page, assignedId);
  const reply = commentOf(drawer, cardReplyId);
  await hoverCommentText(page, reply.wrapper, reply.bar);
  const list = await boxOf(view.locator('.wl-thread-replies'));
  expect((await boxOf(reply.bar)).y, 'the bar is not clipped').toBeGreaterThanOrEqual(list.y);
  const buttons = card.wrapper.locator('.wl-comment-actions button');
  // The thread view has no "Reply" and the assignee is a chip, so Resolve is the only button.
  await expect(buttons).toHaveCount(1);
  for (const button of await buttons.all()) {
    const box = await boxOf(button);
    expect(
      await button.evaluate((node, point) => node.contains(document.elementFromPoint(point.x, point.y)), {
        x: box.x + box.width / 2,
        y: box.y + box.height / 2,
      })
    ).toBe(true);
  }
  const resolve = card.wrapper.locator('.comment-resolve-check');
  const box = await boxOf(resolve);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 10 });
  await clickUnderPointer(page);
  await expect(resolve).toHaveAccessibleName('Reopen');
});

test('tooltips under the hover bar do not take it', async ({ workspace, openAs }) => {
  const { page, drawer, assignedId, resolvedId } = await openHoverBarTask(workspace, openAs);

  // The header buttons lie under the bar: their tooltips must not open over the way up.
  for (const [id, label] of [
    [assignedId, 'Resolve'],
    [resolvedId, 'Reopen'],
  ] as const) {
    const { bar, wrapper } = commentOf(drawer, id);
    await hoverCommentText(page, wrapper, bar);
    const check = await boxOf(wrapper.locator('.comment-resolve-check'));
    const checkX = check.x + check.width / 2;
    await page.mouse.move(checkX, check.y + check.height / 2, { steps: 5 });
    await expect(page.getByRole('tooltip', { name: label, exact: true })).toBeVisible();
    const barBox = await boxOf(bar);
    expect(checkX, 'the button is under the bar').toBeGreaterThan(barBox.x);
    await page.mouse.move(checkX, barBox.y + barBox.height / 2, { steps: 5 });
    // Longer than the hide delay with its fade: a bar that lost the pointer to the tooltip is gone by now.
    await page.waitForTimeout(700);
    await expect(bar).toBeVisible();
    const button = await boxOf(bar.locator('.comment-copy-link-btn'));
    await page.mouse.move(button.x + button.width / 2, button.y + button.height / 2, { steps: 5 });
    await page.evaluate(() => navigator.clipboard.writeText(''));
    await clickUnderPointer(page);
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(`${APP_URL}/worklenz/c/${id}`);
  }

  // The tooltip of a reaction opens over the comment: lingering in it must not take the pointer off it.
  const card = commentOf(drawer, assignedId);
  const emoji = card.bar.locator('.quick-emoji').first();
  await movePointerToBar(page, card.wrapper, card.bar, emoji);
  await clickUnderPointer(page);
  await expect(card.wrapper.locator('.reaction')).toBeVisible();
  await hoverCommentText(page, card.wrapper, card.bar);
  const pill = await boxOf(card.wrapper.locator('.reaction'));
  const pillX = pill.x + pill.width / 2;
  await page.mouse.move(pillX, pill.y + pill.height / 2, { steps: 5 });
  // By name: the tooltip of the clicked emoji may still be fading out, and this one opens with a delay.
  const tip = await boxOf(page.getByRole('tooltip', { name: workspace.owner.name }));
  await page.mouse.move(pillX, tip.y + tip.height / 2, { steps: 5 });
  await page.waitForTimeout(700);
  await expect(card.bar).toBeVisible();
});

/** What must be the same for every comment: geometry relative to the item, type sizes and the bare surface. */
function layoutOf(item: Locator) {
  return item.evaluate((element) => {
    const part = (selector: string) => element.querySelector(selector)!;
    const frame = element.getBoundingClientRect();
    const surface = getComputedStyle(element);
    const header = part('.wl-comment-header').getBoundingClientRect();
    const avatar = part('.wl-comment-avatar').getBoundingClientRect();
    const author = getComputedStyle(part('.wl-comment-author'));
    const body = part('.wl-comment-body');
    return {
      headerTop: header.top - frame.top,
      headerHeight: header.height,
      avatarLeft: avatar.left - frame.left,
      avatarWidth: avatar.width,
      author: `${author.fontSize} ${author.fontWeight}`,
      time: getComputedStyle(part('.wl-comment-time')).fontSize,
      bodyIndent: body.getBoundingClientRect().left - frame.left,
      bodyMargin: getComputedStyle(body).margin,
      surface: `${surface.backgroundColor} ${surface.borderTopWidth} ${surface.boxShadow}`,
    };
  });
}

const COMMENT_LAYOUT = {
  headerTop: 0,
  headerHeight: 24,
  avatarLeft: 0,
  avatarWidth: 24,
  author: '13px 600',
  time: '12px',
  bodyIndent: 32,
  bodyMargin: '2px 0px 0px 32px',
  surface: 'rgba(0, 0, 0, 0) 0px none',
};

for (const theme of ['light', 'dark'] as const) {
  test(`regular, assigned and resolved comments share one layout in the ${theme} theme`, async ({ workspace, openAs }) => {
    const { drawer, otherId, replyId, assignedId, cardReplyId, resolvedId, ownId } = await openHoverBarTask(
      workspace,
      openAs,
      theme
    );
    const item = (id: string) => drawer.locator(`#comment-${id}`);
    // Roots in the order of the list, with the gap above each: a thread pill takes 6px and 26px more.
    const roots = [otherId, assignedId, resolvedId, ownId];
    const gaps = [44, 44, 12];

    for (const id of roots) await expect.poll(() => layoutOf(item(id))).toEqual(COMMENT_LAYOUT);
    for (let index = 1; index < roots.length; index++) {
      const [above, below] = [await boxOf(item(roots[index - 1])), await boxOf(item(roots[index]))];
      expect(below.y - above.y - above.height, `gap above comment ${index}`).toBeCloseTo(gaps[index - 1], 0);
    }

    // Thread state only adds controls to the header: Assign, Reply, Resolve on an open root comment.
    const controls = (id: string) => item(id).locator('.wl-comment-actions').getByRole('button');
    await expect(controls(otherId)).toHaveCount(3);
    await expect(controls(ownId)).toHaveCount(3);
    await expect(controls(assignedId)).toHaveCount(2);
    await expect(controls(resolvedId)).toHaveCount(1);
    await expect(item(assignedId).locator('.wl-comment-header .comment-assignee-chip')).toHaveCSS('height', '22px');
    await expect(item(resolvedId)).toContainText(`Resolved by ${workspace.owner.name}`);

    // Replies are the same item, without thread controls.
    for (const [rootId, id] of [
      [otherId, replyId],
      [assignedId, cardReplyId],
    ]) {
      await openThread(drawer.page(), rootId);
      await expect.poll(() => layoutOf(item(id))).toEqual(COMMENT_LAYOUT);
      await expect(controls(id)).toHaveCount(0);
      await leaveThread(drawer.page());
    }
  });
}

test('on a phone the header of an assigned comment keeps its names, time and controls', async ({ workspace, openAs }) => {
  const { owner, member } = workspace;
  const names = { author: 'Maximilian Featherstonehaugh', assignee: 'Alexandra Konstantinopolskaya' };
  await owner.api.must('PUT', '/api/v1/settings/profile', { name: names.author });
  await member.api.must('PUT', '/api/v1/settings/profile', { name: names.assignee });
  const projectId = owner.seedProjectId;
  const taskId = await owner.api.createTask(projectId, 'Phone header task', { status: 'To Do' });
  const { id } = await owner.api.must<{ id: string }>('POST', '/api/v1/task-comments', {
    task_id: taskId,
    content: '<p>Please check the totals</p>',
    assignee_id: member.userId,
    attachments: [],
  });

  const page = await openAs(owner, { viewport: { width: 375, height: 740 }, hasTouch: true, isMobile: true });
  await page.goto(projectUrl(projectId, taskId));
  const header = drawerOf(page).locator(`#comment-${id} .wl-comment-header`);
  const author = header.locator('.wl-comment-author');
  const time = header.locator('.wl-comment-time');
  const chip = header.locator('.comment-assignee-chip');
  const avatar = chip.locator('.ant-avatar');
  const buttons = header.locator('.wl-comment-actions button');
  await expect(author).toHaveAttribute('title', names.author);
  await expect(buttons).toHaveCount(2);

  // A phone has no room for one line: the time and the assignee move under the author.
  for (const width of [430, 393, 375, 360, 320]) {
    await page.setViewportSize({ width, height: 740 });
    // The names may end in an ellipsis; the time and the buttons stay whole and inside the drawer.
    await expectFitsDrawer(page, [time, buttons.first(), buttons.last()], `${width}px`);
    const [row, last, first, name] = [
      await boxOf(header),
      await boxOf(buttons.last()),
      await boxOf(buttons.first()),
      await boxOf(author),
    ];
    expect(last.x + last.width, `${width}px: buttons end with the header`).toBeLessThanOrEqual(row.x + row.width + 0.5);
    expect(name.x + name.width, `${width}px: the author stops before the buttons`).toBeLessThanOrEqual(first.x);
    await expect
      .poll(async () => Math.round((await boxOf(header)).height / 24), { message: `${width}px: header rows` })
      .toBe(2);
    const face = await boxOf(avatar);
    expect(face.width, `${width}px: the assignee avatar is not squeezed`).toBeCloseTo(face.height, 1);
    expect(face.width).toBeGreaterThanOrEqual(16);
    expect((await boxOf(author)).width, `${width}px: author`).toBeGreaterThanOrEqual(56);
    expect(await time.evaluate((node) => node.scrollWidth <= node.clientWidth), `${width}px: time is whole`).toBe(true);
    // On the common phone widths the second row has room for the whole assignee name.
    if (width >= 375) {
      const assignee = chip.locator('.comment-assignee-chip-name');
      const whole = await assignee.evaluate((node) => node.scrollWidth <= node.clientWidth);
      expect(whole, `${width}px: the assignee name is whole`).toBe(true);
    }
  }
});

test('a short author name stays whole, a read-only check stays green and the composer keeps Assign', async ({
  workspace,
  openAs,
}) => {
  const { owner, member } = workspace;
  await owner.api.must('PUT', '/api/v1/settings/profile', { name: 'Olga Owner' });
  await member.api.must('PUT', '/api/v1/settings/profile', { name: 'Maximilian Featherstonehaugh' });
  const projectId = owner.seedProjectId;
  const taskId = await owner.api.createTask(projectId, 'Header states task', { status: 'To Do' });
  const team = (await member.api.session()).user as { team_member_id: string };
  await owner.api.must('POST', '/api/v1/project-members', { project_id: projectId, team_member_id: team.team_member_id });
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
  const assignedId = await comment('<p>Please check the totals</p>', { assignee_id: member.userId });
  // "(edited)" takes more of the row, which is what left the author a fraction of a pixel short.
  await owner.api.must('PUT', `/api/v1/task-comments/${assignedId}`, {
    task_id: taskId,
    content: '<p>Please check the totals once more</p>',
    mentions: [],
  });
  const resolvedId = await comment('<p>Resolved one</p>');
  const orphanId = await comment('<p>Root to delete</p>');
  await comment('<p>Reply that stays</p>', { parent_comment_id: orphanId });
  await owner.api.must('PATCH', `/api/v1/task-comments/${resolvedId}/resolve`);
  await owner.api.must('PATCH', `/api/v1/task-comments/${orphanId}/resolve`);
  await owner.api.must('DELETE', `/api/v1/task-comments/${orphanId}/${taskId}`);

  const page = await openAs(owner);
  // The narrowest drawer a desktop allows.
  await page.addInitScript(() => window.localStorage.setItem('worklenz.taskDrawer.width', '420'));
  await page.goto(projectUrl(projectId, taskId));
  const drawer = drawerOf(page);

  // A deleted first comment leaves a check that cannot be toggled; it looks like the one that can.
  const toggle = drawer.locator(`#comment-${resolvedId} button.comment-resolve-check`);
  const readOnly = drawer.locator(`#comment-${orphanId} .comment-resolve-check`);
  await expect(readOnly).toHaveRole('img');
  const green = await toggle.evaluate((node) => getComputedStyle(node).color);
  await expect(readOnly).toHaveCSS('color', green);
  await expect(readOnly).toHaveCSS('width', '24px');

  // The assignee chip gives way before the author: not even a fraction of a pixel comes off a short name.
  const header = drawer.locator(`#comment-${assignedId} .wl-comment-header`);
  const author = header.locator('.wl-comment-author');
  await expect(author).toHaveText('Olga Owner');
  await expect(header.locator('.wl-comment-edited')).toBeVisible();
  await expect(header).toHaveCSS('height', '24px');
  const name = header.locator('.comment-assignee-chip-name');
  expect(await name.evaluate((node) => node.scrollWidth > node.clientWidth), 'the chip is out of room').toBe(true);
  const cut = await author.evaluate((node) => {
    const text = document.createRange();
    text.selectNodeContents(node);
    return text.getBoundingClientRect().width - node.getBoundingClientRect().width;
  });
  expect(cut, 'the author name is whole').toBeLessThanOrEqual(0);

  await drawer.locator('.task-comment-composer .ProseMirror').click();
  const assign = drawer.locator('button.comment-action-btn');
  await expect(assign).toHaveCSS('height', '24px');
  await expect(assign).toHaveCSS('font-size', '12px');
});

async function copyLinkThroughBar(page: Page, drawer: Locator, id: string, theme: string) {
  const { bar, wrapper } = commentOf(drawer, id);
  await expect(bar).toHaveClass(new RegExp(`theme-${theme}`));
  await movePointerToBar(page, wrapper, bar, bar.locator('.comment-copy-link-btn'));
  await page.evaluate(() => navigator.clipboard.writeText(''));
  await clickUnderPointer(page);
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(`${APP_URL}/worklenz/c/${id}`);
}

async function reactThroughBar(page: Page, drawer: Locator, id: string) {
  const { bar, wrapper } = commentOf(drawer, id);
  const emoji = bar.locator('.quick-emoji').first();
  await movePointerToBar(page, wrapper, bar, emoji);
  await expectColorEmojiFont(bar.locator('.quick-emoji'));
  await clickUnderPointer(page);
  const badge = wrapper.locator('.reaction').filter({ hasText: (await emoji.innerText()).trim() });
  await expect(badge).toContainText('1');
  await expectColorEmojiFont(badge.locator('.reaction-emoji'));
}

/** The wrapper and the hover bar of one comment, root or reply. */
function commentOf(drawer: Locator, commentId: string) {
  const wrapper = drawer.locator(`[id="comment-${commentId}"] .comment-wrapper`);
  return { wrapper, bar: wrapper.locator('.comment-hover-bar') };
}

async function boxOf(locator: Locator) {
  await expect(locator).toBeVisible();
  const box = await locator.boundingBox();
  if (!box) throw new Error('Element has no box');
  return box;
}

/** Brings the comment into view and puts the pointer on the start of its text; returns that point. */
async function hoverCommentText(page: Page, wrapper: Locator, bar: Locator) {
  await wrapper.evaluate((element) => element.scrollIntoView({ block: 'center' }));
  await page.mouse.move(5, 5);
  const body = await boxOf(wrapper.locator('.rich-comment-rendered'));
  const text = { x: body.x + Math.min(body.width / 2, 10), y: body.y + body.height / 2 };
  await page.mouse.move(text.x, text.y);
  await expect(bar).toBeVisible();
  return text;
}

/** Hovers the comment text, then moves to `target` through the gap between the comment and its bar. */
async function movePointerToBar(page: Page, wrapper: Locator, bar: Locator, target: Locator) {
  const { x: textX } = await hoverCommentText(page, wrapper, bar);

  const [wrapperBox, barBox, targetBox] = [await boxOf(wrapper), await boxOf(bar), await boxOf(target)];
  const gapY = (barBox.y + barBox.height + wrapperBox.y) / 2;
  const targetX = targetBox.x + targetBox.width / 2;
  await page.mouse.move(textX, gapY, { steps: 5 });
  await expect
    .poll(() => wrapper.evaluate((element) => element.closest('.wl-comment-item')?.matches(':hover')), {
      message: 'the gap under the bar belongs to the hovered comment',
      timeout: 2_000,
    })
    .toBe(true);
  await page.mouse.move(targetX, gapY, { steps: 10 });
  await page.mouse.move(targetX, targetBox.y + targetBox.height / 2, { steps: 5 });
}

/**
 * Hovers the text of a comment and leaves the comment upwards: in a straight line towards the first button of the
 * bar, or up to the height of the bar to go sideways later. Rests there, beside the bar, and returns the point.
 */
async function walkToBarSlowly(page: Page, wrapper: Locator, bar: Locator, route: 'diagonal' | 'up then across') {
  await page.mouse.move(5, 5);
  await expect(bar).toBeHidden();
  const text = await hoverCommentText(page, wrapper, bar);

  const [wrapperBox, barBox] = [await boxOf(wrapper), await boxOf(bar)];
  const emoji = await boxOf(bar.locator('.quick-emoji').first());
  const end = { x: emoji.x + emoji.width / 2, y: emoji.y + emoji.height / 2 };
  const above = wrapperBox.y - 10;
  const rest =
    route === 'diagonal'
      ? { x: text.x + ((text.y - above) / (text.y - end.y)) * (end.x - text.x), y: above }
      : { x: text.x, y: barBox.y + barBox.height / 2 };
  expect(rest.x, 'the pointer rests beside the bar, not on it').toBeLessThan(barBox.x);
  await page.mouse.move(rest.x, rest.y, { steps: 10 });

  // Longer than the hide delay with its fade: speed is what is under test, so a fixed wait is the point.
  await page.waitForTimeout(700);
  await expect(bar).toBeVisible();
  // Nothing of this comment lies over the content above: it takes the hover and the clicks.
  expect(
    await wrapper.evaluate(
      (element, point) => element.parentElement!.contains(document.elementFromPoint(point.x, point.y)),
      rest
    )
  ).toBe(false);
  if (route === 'diagonal') await page.mouse.move(end.x, end.y, { steps: 10 });
  else await page.mouse.move(end.x, rest.y, { steps: 10 });
  await expect(bar).toBeVisible();
  return rest;
}

/** A click exactly where the pointer is: unlike `locator.click()` it cannot jump over the gap. */
async function clickUnderPointer(page: Page) {
  await page.mouse.down();
  await page.mouse.up();
}
