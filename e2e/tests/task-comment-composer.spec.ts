import type { Locator, Page } from '@playwright/test';
import { test, expect } from '../support/fixtures';
import { APP_URL } from '../support/env';
import {
  contrast,
  drawerOf,
  expectFitsDrawer,
  leaveThread,
  openThread,
  projectUrl,
  reloadInTheme,
} from '../support/ui';

/**
 * Task drawer comments: the composer takes the cursor from a click anywhere on its surface, its bottom
 * bar holds Attach and the Visual / Markdown switch, and an assigned comment is resolved and reopened
 * from the check at the right end of its header. Resolved comments stay in the list.
 */

// 1x1 PNG
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhWpcXQAAAABJRU5ErkJggg==',
  'base64'
);

/** The same content as the Visual editor and as Markdown store it. */
const EDITOR_HTML =
  '<p>Intro</p><ul><li><p>one</p></li><li><p>two</p></li></ul><blockquote><p>quoted</p></blockquote>' +
  '<pre><code>x = 1\ny = 2</code></pre>' +
  '<table><tbody><tr><th><p>A</p></th></tr><tr><td><p>1</p></td></tr></tbody></table><p>End</p>' +
  '<details><summary>More</summary><div><p>hidden first<br>hidden second</p><pre><code>a\nb</code></pre></div></details>';
const MARKDOWN =
  'Intro\n\n- one\n- two\n\n> quoted\n\n```\nx = 1\ny = 2\n```\n\n| A |\n|---|\n| 1 |\n\nEnd\n\n' +
  '<details>\n<summary>More</summary>\n\nhidden first\nhidden second\n\n```\na\nb\n```\n\n</details>';

/** Font size and line height of the text blocks of a rendered comment body. */
function typography(body: Locator) {
  return body.evaluate(root =>
    ['p', 'li', 'blockquote p', 'pre code'].map(selector => {
      const style = getComputedStyle(root.querySelector(selector)!);
      return `${selector} ${style.fontSize} ${style.lineHeight}`;
    })
  );
}
const TYPOGRAPHY = ['p', 'li', 'blockquote p', 'pre code'].map(selector => `${selector} 13px 18.85px`);

/** The lines a reader sees inside an open collapsible block. */
async function expectHiddenLines(block: Locator) {
  await expect(block.locator('p')).toBeVisible();
  expect(await block.locator('p').innerText()).toBe('hidden first\nhidden second');
  expect(await block.locator('pre').innerText()).toBe('a\nb');
}

/** Clicks a point of the page given relative to the top-left corner of `target`. */
async function clickAt(page: Page, target: Locator, at: (box: { width: number; height: number }) => [number, number]) {
  const box = await target.boundingBox();
  if (!box) throw new Error('Element is not visible');
  const [dx, dy] = at(box);
  await page.mouse.click(box.x + dx, box.y + dy);
}

test('composer takes focus from any click and offers attach and mode controls', async ({ workspace, openAs }) => {
  const { owner } = workspace;
  const projectId = owner.seedProjectId;
  const taskName = 'Composer focus task';
  const taskId = await owner.api.createTask(projectId, taskName, { status: 'To Do' });

  const page = await openAs(owner);
  await page.goto(projectUrl(projectId, taskId));
  const drawer = drawerOf(page);
  await expect(drawer.getByRole('heading', { name: taskName })).toBeVisible();

  const composer = drawer.locator('.task-comment-composer');
  const surface = composer.locator('.rich-comment-editor-wrapper');
  const editable = composer.locator('.ProseMirror[contenteditable="true"]');
  const blur = async (field: Locator = editable) => {
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await expect(field).not.toBeFocused();
  };

  // Collapsed composer: a click on its padding, not on the text line, focuses the editor and expands it.
  await surface.scrollIntoViewIfNeeded();
  await clickAt(page, surface, () => [6, 4]);
  await expect(editable).toBeFocused();
  await expect(composer.getByRole('toolbar')).toBeVisible();
  await page.keyboard.type('one');

  // Expanded composer: top edge, middle and bottom of the writing area, then the empty part of the bar.
  const content = composer.locator('.rich-comment-content');
  const points: Array<(box: { width: number; height: number }) => [number, number]> = [
    box => [box.width / 2, 2],
    box => [box.width - 24, box.height / 2],
    box => [box.width / 2, box.height - 3],
  ];
  for (const point of points) {
    await blur();
    await clickAt(page, content, point);
    await expect(editable).toBeFocused();
  }

  await blur();
  const toolbar = composer.getByRole('toolbar');
  const spacer = await composer.locator('.rich-comment-toolbar-spacer').boundingBox();
  const bar = await toolbar.boundingBox();
  if (!spacer || !bar) throw new Error('Toolbar is not visible');
  await page.mouse.click(spacer.x + spacer.width / 2, bar.y + bar.height / 2);
  await expect(editable).toBeFocused();
  await page.keyboard.type(' two');
  await expect(editable).toHaveText('one two');

  // Attach is the first button of the bar; a picked file appears as a removable chip.
  await expect(toolbar.getByRole('button').first()).toHaveAccessibleName('Attach files');
  await drawer.getByTestId('composer-file-input').setInputFiles({
    name: 'notes.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('e2e attachment'),
  });
  await expect(composer.locator('.composer-file-chip')).toContainText('notes.txt');
  await composer.getByRole('button', { name: 'Remove notes.txt' }).click();
  await expect(composer.locator('.composer-file-chip')).toHaveCount(0);

  // Visual / Markdown switch keeps the text and the click-to-focus behaviour.
  await composer.getByRole('button', { name: 'Markdown', exact: true }).click();
  const markdown = composer.locator('textarea.rich-comment-markdown-textarea');
  await expect(markdown).toHaveValue('one two');
  await blur(markdown);
  await clickAt(page, surface, () => [6, 4]);
  await expect(markdown).toBeFocused();
  await composer.getByRole('button', { name: 'Visual', exact: true }).click();
  await expect(editable).toHaveText('one two');

  // Two images are posted with the comment, stored, served back and previewed.
  const images = ['first.png', 'second.png'];
  await drawer
    .getByTestId('composer-file-input')
    .setInputFiles(images.map(name => ({ name, mimeType: 'image/png', buffer: PNG })));
  await expect(composer.locator('.composer-file-chip')).toHaveCount(images.length);

  await drawer.getByRole('button', { name: 'Comment', exact: true }).click();
  const comment = drawer.locator('.comment-wrapper').filter({ hasText: 'one two' });
  await expect(comment).toBeVisible();

  for (const name of images) {
    const thumbnail = comment
      .getByRole('button', { name: `Preview attachment ${name}` })
      .locator('a.ant-upload-list-item-thumbnail');
    const url = await thumbnail.getAttribute('href');
    const file = await page.request.get(url!);
    expect(file.status()).toBe(200);
    expect(file.headers()['content-type']).toBe('image/png');
  }

  await comment.getByRole('button', { name: `Preview attachment ${images[0]}` }).click();
  const preview = page.locator('img.file-preview-media');
  await expect(preview).toBeVisible();
  await expect.poll(() => preview.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
});

test('assigned comment is resolved and reopened from its header and stays visible', async ({
  workspace,
  openAs,
}) => {
  const { owner, member } = workspace;
  const projectId = owner.seedProjectId;
  const taskName = 'Assigned comment task';
  const taskId = await owner.api.createTask(projectId, taskName, { status: 'To Do' });
  const root = await owner.api.must<{ id: string }>('POST', '/api/v1/task-comments', {
    task_id: taskId,
    content: '<p>Please check the figures</p>',
    assignee_id: member.userId,
    attachments: [],
  });
  await owner.api.must('POST', '/api/v1/task-comments', {
    task_id: taskId,
    content: '<p>The figures are in the report</p>',
    parent_comment_id: root.id,
    attachments: [],
  });
  const comment = async (content: string, extra: Record<string, unknown> = {}) =>
    (
      await owner.api.must<{ id: string }>('POST', '/api/v1/task-comments', {
        task_id: taskId,
        content,
        attachments: [],
        ...extra,
      })
    ).id;
  const bubble = await comment(EDITOR_HTML);
  const reply = await comment(EDITOR_HTML, { parent_comment_id: bubble });
  const assigned = await comment(EDITOR_HTML, { assignee_id: member.userId });
  const plain = await comment('first line\nsecond line');
  const quoted = await comment('<blockquote>quoted</blockquote>Line one\nLine two');
  const rawMarkdown = await comment('**bold** and a &lt; b');
  const spaced = await comment('<p>col1      col2</p>');
  // Posted last: only the latest own comment can be edited.
  const markdown = await comment(MARKDOWN, { format: 'markdown' });

  const page = await openAs(owner);
  await page.goto(projectUrl(projectId, taskId));
  const drawer = drawerOf(page);
  await expect(drawer.getByRole('heading', { name: taskName })).toBeVisible();

  const thread = drawer.locator(`[data-thread-id="${root.id}"]`);
  const card = thread.locator(`#comment-${root.id}`);
  const check = card.locator('.comment-resolve-check');
  await expect(card).toContainText('Please check the figures');
  await expect(check).toHaveAccessibleName('Resolve');

  // The control sits at the right end of the comment header, after the author name.
  await card.scrollIntoViewIfNeeded();
  const headerBox = await card.locator('.wl-comment-header').boundingBox();
  const checkBox = await check.boundingBox();
  const authorBox = await card.locator('.wl-comment-author').boundingBox();
  if (!headerBox || !checkBox || !authorBox) throw new Error('Comment is not visible');
  expect(headerBox.x + headerBox.width - (checkBox.x + checkBox.width)).toBeLessThan(1);
  expect(checkBox.y).toBeCloseTo(headerBox.y, 0);
  expect(authorBox.x + authorBox.width).toBeLessThanOrEqual(checkBox.x);

  const expectResolved = async () => {
    await expect(check).toHaveAccessibleName('Reopen');
    await expect(card).toHaveClass(/is-resolved/);
    await expect(card).toContainText(`Resolved by ${owner.name}`);
    await expect(card.getByText('Please check the figures')).toBeVisible();
    await expect(thread.getByTestId('thread-pill')).toContainText('1 reply');
  };

  // Every kind of comment reads the same, however its content was stored.
  const body = (id: string) => drawer.locator(`#comment-${id} .rich-comment-rendered`);
  await expect(body(markdown).locator('li')).toHaveCount(2);
  // The only line break is the one typed inside the collapsible block.
  await expect(body(markdown).locator('br')).toHaveCount(1);
  for (const id of [bubble, assigned, markdown]) {
    expect(await typography(body(id))).toEqual(TYPOGRAPHY);
  }
  await openThread(page, bubble);
  expect(await typography(body(reply))).toEqual(TYPOGRAPHY);
  await leaveThread(page);
  const height = async (id: string) => (await body(id).boundingBox())!.height;
  expect(await height(markdown)).toBeCloseTo(await height(bubble), 0);

  // A collapsible block is closed at first, toggles, and reads the same open, however it was stored.
  const expectToggles = async (id: string) => {
    const block = body(id).locator('details');
    await expect(block).not.toHaveAttribute('open');
    await expect(block.locator('p')).toBeHidden();
    await block.locator('summary').click();
    await expectHiddenLines(block);
    await block.locator('summary').click();
    await expect(block.locator('p')).toBeHidden();
  };
  for (const id of [bubble, markdown]) await expectToggles(id);
  for (const id of [bubble, markdown]) await body(id).locator('summary').click();
  expect(await height(markdown)).toBeCloseTo(await height(bubble), 0);
  await expect(body(plain).locator('br')).toHaveCount(1);
  await expect(body(quoted)).toHaveText('quotedLine oneLine two');
  await expect(body(quoted).locator('br')).toHaveCount(1);
  await expect(body(rawMarkdown).locator('strong')).toHaveText('bold');
  await expect(body(rawMarkdown)).toHaveText('bold and a < b');
  // innerText follows the layout, so it shows whether the runs of spaces are on screen.
  expect(await body(spaced).innerText()).toBe('col1      col2');

  await drawer.locator(`#comment-${markdown}`).hover();
  await drawer.locator(`#comment-${markdown}`).getByRole('button', { name: 'edit' }).click();
  const editor = drawer.locator(`#comment-${markdown} .ProseMirror`);
  await expect(editor.locator('ul > li')).toHaveCount(2);
  // The last one is the editor's own empty line for typing after the block.
  await expect(editor.locator(':scope > p')).toHaveText(['Intro', 'End', '']);
  const editorBlock = editor.locator('div[data-type="details"]');
  await expect(editorBlock.locator('p')).toBeHidden();
  await editorBlock.locator(':scope > button').click();
  await expectHiddenLines(editorBlock);
  // The editor stores whether a block is open.
  await editorBlock.locator(':scope > button').click();

  // Saving what the editor shows neither adds nor loses a line.
  await editor.getByText('End', { exact: true }).click();
  await page.keyboard.press('End');
  await page.keyboard.type(' saved');
  await drawer.locator(`#comment-${markdown}`).getByRole('button', { name: 'Save' }).click();
  await expect(body(markdown)).toContainText('End saved');
  await page.reload();
  await expect(body(markdown).locator('br')).toHaveCount(1);
  await expectToggles(markdown);
  await body(bubble).locator('summary').click();
  await body(markdown).locator('summary').click();
  expect(await height(markdown)).toBeCloseTo(await height(bubble), 0);

  await check.click();
  await expectResolved();
  const assignedCard = drawer.locator(`[data-thread-id="${assigned}"]`);
  await assignedCard.locator('.comment-resolve-check').click();
  await expect(assignedCard.locator(`#comment-${assigned}`)).toHaveClass(/is-resolved/);
  expect(await typography(body(assigned))).toEqual(TYPOGRAPHY);
  await page.reload();
  await expect(drawer.getByRole('heading', { name: taskName })).toBeVisible();
  await expectResolved();

  await check.click();
  await expect(check).toHaveAccessibleName('Resolve');
  await expect(card).not.toHaveClass(/is-resolved/);
  await page.reload();
  await expect(drawer.getByRole('heading', { name: taskName })).toBeVisible();
  await expect(check).toHaveAccessibleName('Resolve');
  await expect(thread.getByTestId('thread-pill')).toContainText('1 reply');

  // A comment cannot hold an image: its address stays as a link, also after saving an edit.
  const image = await comment('Screenshot:\n\n![failing chart](https://example.com/chart.png)');
  await page.reload();
  const imageLink = body(image).getByRole('link', { name: 'failing chart' });
  await expect(imageLink).toHaveAttribute('href', 'https://example.com/chart.png');
  await drawer.locator(`#comment-${image}`).hover();
  await drawer.locator(`#comment-${image}`).getByRole('button', { name: 'edit' }).click();
  await drawer.locator(`#comment-${image} .ProseMirror`).getByText('Screenshot:').click();
  await page.keyboard.press('End');
  await page.keyboard.type(' saved');
  await drawer.locator(`#comment-${image}`).getByRole('button', { name: 'Save' }).click();
  await expect(body(image)).toContainText('Screenshot: saved');
  await page.reload();
  await expect(imageLink).toHaveAttribute('href', 'https://example.com/chart.png');

  // Links stay readable on own and other people's bubbles, also the ones that arrive as plain Markdown.
  const invited = (await member.api.session()).user as { team_member_id: string };
  await owner.api.must('POST', '/api/v1/project-members', {
    project_id: projectId,
    team_member_id: invited.team_member_id,
  });
  const ownLink = await comment('see [the docs](https://example.com/docs)');
  const otherLink = (
    await member.api.must<{ id: string }>('POST', '/api/v1/task-comments', {
      task_id: taskId,
      content: 'see https://example.com/other',
      attachments: [],
    })
  ).id;
  for (const theme of ['light', 'dark']) {
    await page.evaluate(value => window.localStorage.setItem('theme', value), theme);
    await page.reload();
    await expect(page.locator('html')).toHaveClass(new RegExp(theme));
    for (const id of [ownLink, otherLink]) {
      await expect.poll(() => contrast(body(id).getByRole('link'))).toBeGreaterThanOrEqual(4.5);
    }
  }

  // The task list shows the latest comment with the mentioned name instead of its stored placeholder.
  await comment(`<p>Thanks @${member.name}</p>`, {
    mentions: [{ team_member_id: invited.team_member_id, name: member.name }],
  });
  await owner.api.must('PUT', `/api/v1/tasks/list/columns/${projectId}`, { key: 'COMMENTS', pinned: true });
  await page.goto(projectUrl(projectId));
  const preview = page.locator('.comments-column-preview');
  await expect(preview).toHaveText(`Thanks @${member.name}`);
});

test('Escape closes only the More menu and leaves the task drawer open', async ({ workspace, openAs }) => {
  const { owner } = workspace;
  const projectId = owner.seedProjectId;
  const taskName = 'More menu Escape task';
  const taskId = await owner.api.createTask(projectId, taskName, { status: 'To Do' });
  const root = await owner.api.must<{ id: string }>('POST', '/api/v1/task-comments', {
    task_id: taskId,
    content: '<p>Please check the figures</p>',
    attachments: [],
  });

  const page = await openAs(owner);
  await page.goto(projectUrl(projectId, taskId));
  const drawer = drawerOf(page);
  const heading = drawer.getByRole('heading', { name: taskName });
  await expect(heading).toBeVisible();

  // Opened by mouse, the menu leaves the focus in the writing area; Escape must still reach it first.
  const expectEscapeClosesOnlyTheMenu = async (scope: Locator) => {
    const editable = scope.locator('.ProseMirror[contenteditable="true"]');
    await editable.click();
    await page.keyboard.type('draft');
    const more = scope.getByRole('button', { name: 'More formatting' });
    await more.click();
    const menu = page.getByRole('group', { name: 'More formatting' });
    await expect(menu).toBeVisible();
    await expect(editable).toBeFocused();

    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
    await expect(more).toBeFocused();
    // Not the task heading: the thread view takes the place of the drawer body.
    await expect(drawer).toBeVisible();
    await expect(editable).toHaveText('draft');
  };

  const composer = drawer.locator('.task-comment-composer');
  await expectEscapeClosesOnlyTheMenu(composer);

  await drawer.locator(`[data-thread-id="${root.id}"]`).getByRole('button', { name: /Reply$/ }).click();
  const view = drawer.getByTestId('comment-thread-view');
  await expect(view).toBeVisible();
  await expectEscapeClosesOnlyTheMenu(composer);
  await expect(view).toBeVisible();

  // The next Escape leaves the thread, the one after it closes the drawer.
  await page.keyboard.press('Escape');
  await expect(view).toHaveCount(0);
  await expect(heading).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(drawer).toHaveCount(0);
});

test('unsent comment and reply drafts survive tab switches, reopening, reload and a failed send', async ({ workspace, openAs }) => {
  const { owner } = workspace;
  const projectId = owner.seedProjectId;
  const taskName = 'Draft persistence task';
  const taskId = await owner.api.createTask(projectId, taskName, { status: 'To Do' });
  const root = await owner.api.must<{ id: string }>('POST', '/api/v1/task-comments', {
    task_id: taskId,
    content: '<p>Please check the figures</p>',
    attachments: [],
  });

  const page = await openAs(owner);
  await page.goto(projectUrl(projectId, taskId));
  const drawer = drawerOf(page);
  const heading = drawer.getByRole('heading', { name: taskName });
  await expect(heading).toBeVisible();

  // One composer: the feed's draft and the thread's draft take turns in it.
  const composer = drawer.locator('.task-comment-composer .ProseMirror');
  const thread = drawer.locator(`.comment-thread[data-thread-id="${root.id}"]`);
  const view = drawer.getByTestId('comment-thread-view');
  const expectDrafts = async () => {
    await expect(composer).toHaveText('unsent comment');
    await thread.getByRole('button', { name: /Reply$/ }).click();
    await expect(composer).toHaveText('unsent reply');
    await leaveThread(page);
  };

  await composer.click();
  await page.keyboard.type('unsent comment');
  await thread.getByRole('button', { name: /Reply$/ }).click();
  await expect(view).toBeVisible();
  await expect(composer).toBeFocused();
  await expect(composer).toHaveText('');
  await page.keyboard.type('unsent reply');
  await leaveThread(page);

  await drawer.getByRole('tab', { name: 'Activity Log' }).click();
  await expect(composer).toBeHidden();
  await drawer.getByRole('tab', { name: 'Info' }).click();
  await expectDrafts();

  // Closed and reopened from the list, without a page load.
  await drawer.locator('.ant-drawer-close').click();
  await expect(drawer).toHaveCount(0);
  const row = page.getByTestId('virtuoso-item-list').locator('[class~="group/row"]').filter({ hasText: taskName });
  await row.hover();
  await row.getByRole('button', { name: /Open$/ }).click();
  await expect(heading).toBeVisible();
  await expectDrafts();

  await page.reload();
  await expect(heading).toBeVisible();
  await expectDrafts();

  // The restored composer, with everything it holds, stays inside the drawer in both themes and on a phone.
  const composers = drawer.locator('.task-comment-composer, .composer-actions');
  const expectComposerFits = async (label: string) => {
    await expect(composers).toHaveCount(2);
    await expectFitsDrawer(
      page,
      [...(await composers.all()), ...(await composers.locator('button:visible').all())],
      label
    );
  };
  for (const { theme, width } of [
    { theme: 'light', width: 1280 },
    { theme: 'dark', width: 1280 },
    { theme: 'dark', width: 375 },
    { theme: 'light', width: 375 },
  ] as const) {
    await page.setViewportSize({ width, height: 800 });
    await reloadInTheme(page, theme);
    await expect(composer).toHaveText('unsent comment');
    await expectComposerFits(`feed, ${theme} at ${width}px`);
    await thread.getByRole('button', { name: /Reply$/ }).click();
    await expect(composer).toHaveText('unsent reply');
    await expectComposerFits(`thread, ${theme} at ${width}px`);
  }
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.reload();
  await expect(composer).toHaveText('unsent comment');

  // A send that fails, with a server error or without a network, keeps the text and the file for a retry.
  const fileInput = drawer.getByTestId('composer-file-input');
  const chips = drawer.locator('.task-comment-composer .composer-file-chip');
  await fileInput.setInputFiles({ name: 'comment.txt', mimeType: 'text/plain', buffer: Buffer.from('comment file') });
  await thread.getByRole('button', { name: /Reply$/ }).click();
  await expect(chips).toHaveCount(0);
  await fileInput.setInputFiles({ name: 'reply.txt', mimeType: 'text/plain', buffer: Buffer.from('reply file') });
  await leaveThread(page);
  // A send refused at once can leave Ant Design's zero-width spinner in the button, named "loading",
  // so the name allows it and the end of sending is read from the button state.
  const send = drawer.getByRole('button', { name: /^(loading )?Comment$/ });
  const sendReply = drawer.getByTestId('thread-composer').getByRole('button', { name: /^(loading )?Reply$/ });

  let outage: 'server error' | 'offline' | null = 'server error';
  let refused = 0;
  await page.route('**/api/v1/task-comments', route => {
    if (route.request().method() !== 'POST' || !outage) return route.fallback();
    refused += 1;
    if (outage === 'offline') return route.abort('internetdisconnected');
    return route.fulfill({
      status: 500,
      headers: { 'access-control-allow-origin': APP_URL, 'access-control-allow-credentials': 'true' },
      json: { done: false, message: 'The comment store is down' },
    });
  });
  for (const [failure, message, replyMessage] of [
    ['server error', 'The comment store is down', 'The comment store is down'],
    ['offline', 'Failed to save comment. Please try again.', 'Failed to send reply. Try again.'],
  ] as const) {
    outage = failure;
    const before = refused;
    const error = (text: string) => page.locator('.ant-message-error').filter({ hasText: text }).last();
    await send.click();
    await expect(error(message)).toBeVisible();
    await expect(send).not.toHaveClass(/ant-btn-loading/);
    await expect(composer).toHaveText('unsent comment');
    await expect(chips).toContainText('comment.txt');

    await thread.getByRole('button', { name: /Reply$/ }).click();
    await sendReply.click();
    await expect.poll(() => refused).toBe(before + 2);
    await expect(error(replyMessage)).toBeVisible();
    await expect(sendReply).not.toHaveClass(/ant-btn-loading/);
    await expect(composer).toHaveText('unsent reply');
    await expect(chips).toContainText('reply.txt');
    await leaveThread(page);
  }

  // The retry goes through, and a sent draft is gone for good.
  outage = null;
  await send.click();
  await expect(composer).toHaveText('');
  await expect(chips).toHaveCount(0);
  await thread.getByRole('button', { name: /Reply$/ }).click();
  await sendReply.click();
  await expect(composer).toHaveText('');
  await expect(view).toContainText('unsent reply');
  await page.reload();
  await expect(heading).toBeVisible();
  await expect(composer).toHaveText('');
  await expect(await openThread(page, root.id)).toContainText('unsent reply');
  await expect(composer).toHaveText('');
  const stored = (await owner.api.getComments(taskId)).map(comment => comment.content);
  expect(stored.filter(content => content.includes('unsent comment'))).toHaveLength(1);
  expect(stored.filter(content => content.includes('unsent reply'))).toHaveLength(1);
});

test('a drafted assignee stays on screen when the member list fails to load', async ({ workspace, openAs }) => {
  const { owner } = workspace;
  const projectId = owner.seedProjectId;
  const taskName = 'Draft assignee task';
  const taskId = await owner.api.createTask(projectId, taskName, { status: 'To Do' });

  const page = await openAs(owner);
  await page.goto(projectUrl(projectId, taskId));
  const drawer = drawerOf(page);
  const heading = drawer.getByRole('heading', { name: taskName });
  await expect(heading).toBeVisible();

  const composer = drawer.locator('.task-comment-composer .ProseMirror');
  await composer.click();
  await page.keyboard.type('for the owner');
  await drawer.getByRole('button', { name: /Assign$/ }).click();
  const picker = page.locator('.comment-assignee-popover');
  await expect(picker).toBeVisible();
  // The popover moves while it zooms in, and a click made then can miss the option.
  await expect(page.locator('.comment-assignee-popover[class*="ant-zoom-"]')).toHaveCount(0);
  await picker.getByRole('option').filter({ hasText: owner.name }).click();
  const chip = drawer.locator('.composer-actions').getByTestId('comment-assignee-chip');
  await expect(chip).toContainText(owner.name);

  await page.route(`**/api/v1/project-members/${projectId}`, route => route.fulfill({ status: 500 }));
  await page.reload();
  await expect(heading).toBeVisible();
  await expect(composer).toHaveText('for the owner');
  await expect(chip).toContainText(owner.name);

  const sent = page.waitForRequest(
    request => request.method() === 'POST' && request.url().endsWith('/api/v1/task-comments')
  );
  await drawer.getByRole('button', { name: 'Comment', exact: true }).click();
  expect((await sent).postDataJSON().assignee_id).toBe(owner.userId);
  await expect(composer).toHaveText('');
});
