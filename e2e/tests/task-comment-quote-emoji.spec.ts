import type { Locator, Page } from '@playwright/test';
import { test, expect } from '../support/fixtures';
import {
  drawerOf,
  expectColorEmojiFont,
  leaveThread,
  openThread,
  projectUrl,
  setDescriptionInDrawer,
} from '../support/ui';

/**
 * Task drawer comments: selected text of a comment or of the description is quoted into the
 * composer of the feed or of the open thread, and the emoji picker serves reactions and that composer.
 */

const EMOJI_DATA_FILE = /\/assets\/json\/compact-[^/]*\.json$/;

const pickerOf = (page: Page) => page.getByRole('dialog', { name: 'Emoji picker' });
// A click on a cell of a still animating popover makes Playwright retry with another scroll
// alignment, which scrolls the page and moves the popover from under the pointer.
const pickerSettled = async (page: Page) => {
  await expect(pickerOf(page)).toBeVisible();
  await expect(page.locator('.ant-popover[class*="ant-zoom-big"]')).toHaveCount(0);
};

const reactionOf = (card: Locator, emoji: string) => card.locator('.reaction').filter({ hasText: emoji });

// The action bar of the comment that shows `words`.
const barOf = (words: Locator) =>
  words
    .locator('xpath=ancestor::*[contains(concat(" ", @class, " "), " comment-wrapper ")][1]')
    .locator('.comment-hover-bar');

// A plain click retries until nothing covers the target, so it passes on a button that a person cannot hit.
const expectUncovered = (target: Locator) =>
  expect
    .poll(() =>
      target.evaluate(node => {
        const box = node.getBoundingClientRect();
        return node.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
      }),
    )
    .toBe(true);

test('a reaction from the picker and a reply with an emoji survive a reload', async ({
  workspace,
  openAs,
}) => {
  const { owner } = workspace;
  const projectId = owner.seedProjectId;
  const taskName = 'Picker reaction task';
  const taskId = await owner.api.createTask(projectId, taskName, { status: 'To Do' });
  const root = await owner.api.must<{ id: string }>('POST', '/api/v1/task-comments', {
    task_id: taskId,
    content: '<p>Release is ready</p>',
    attachments: [],
  });
  await owner.api.must('POST', '/api/v1/task-comments', {
    task_id: taskId,
    content: '<p>Notes are attached</p>',
    parent_comment_id: root.id,
    attachments: [],
  });

  const page = await openAs(owner);
  const emojiDataRequests: string[] = [];
  page.on('request', request => {
    if (EMOJI_DATA_FILE.test(request.url())) emojiDataRequests.push(request.url());
  });
  await page.goto(projectUrl(projectId, taskId));
  const drawer = drawerOf(page);
  await expect(drawer.getByTestId('thread-pill')).toContainText('1 reply');
  const card = drawer.locator(`#comment-${root.id}`);

  await card.getByText('Release is ready').hover();
  await expect(card.locator('.comment-add-reaction').first()).toBeVisible();
  expect(emojiDataRequests).toEqual([]);

  await card.locator('.comment-add-reaction').first().click();
  await pickerSettled(page);
  const search = pickerOf(page).getByRole('textbox', { name: 'Search emoji' });
  await expect(search).toBeFocused();
  // The first section of the grid, the common emoji.
  await expectColorEmojiFont(pickerOf(page).locator('.emoji-picker-cells').first().locator('.emoji-picker-cell'));
  // The picker belongs to the hover bar, which must not swallow the clicks made inside it.
  await pickerOf(page).getByRole('tab', { name: 'Animals & nature' }).click();
  await page.keyboard.press('ArrowDown');
  await expect(search).not.toBeFocused();
  await search.click();
  await expect(search).toBeFocused();
  await search.fill('rocket');
  await pickerOf(page).getByRole('button', { name: 'rocket', exact: true }).click();
  await expect(reactionOf(card, '🚀')).toHaveAttribute('aria-pressed', 'true');
  // A choice made with the mouse does not hold the bar open once the pointer has left the comment.
  await drawer.getByRole('heading', { name: taskName }).hover();
  await expect(card.locator('.comment-hover-bar').first()).toBeHidden();
  // Nor does it drop the focus to the page: Escape still closes the task.
  await page.keyboard.press('Escape');
  await expect(drawer).toBeHidden();

  await page.goto(projectUrl(projectId, taskId));
  await expect(reactionOf(card, '🚀')).toHaveText(/1/);

  // The same after a refused deletion.
  await card.getByText('Release is ready').hover();
  await card.locator('.comment-hover-bar').first().getByRole('button', { name: 'delete' }).click();
  const refuse = page.getByRole('button', { name: 'No', exact: true });
  await refuse.click();
  // While it fades out, the confirmation still holds whatever focus it took.
  await expect(refuse).toBeHidden();
  await page.keyboard.press('Escape');
  await expect(drawer).toBeHidden();
  await page.goto(projectUrl(projectId, taskId));

  // One reaction per person: a named one replaces the emoji and is stored under its key.
  await card.getByRole('button', { name: 'Add reaction' }).last().click();
  await pickerSettled(page);
  await pickerOf(page).getByRole('button', { name: 'red heart' }).first().click();
  await expect(reactionOf(card, '❤️')).toHaveAttribute('aria-pressed', 'true');
  await expect(reactionOf(card, '🚀')).toHaveCount(0);

  await page.reload();
  await expect(reactionOf(card, '❤️')).toHaveText(/1/);

  // The composer of a thread has the same picker.
  const thread = drawer.locator(`.comment-thread[data-thread-id="${root.id}"]`);
  await thread.getByRole('button', { name: /Reply$/ }).click();
  const replyComposer = drawer.getByTestId('thread-composer');
  const replyEditable = replyComposer.locator('.ProseMirror[contenteditable="true"]');
  await expect(replyEditable).toBeFocused();
  await page.keyboard.type('Ship it ');
  await replyComposer.getByRole('button', { name: 'Insert emoji' }).click();
  await pickerSettled(page);
  await pickerOf(page).getByRole('textbox', { name: 'Search emoji' }).fill('rocket');
  await pickerOf(page).getByRole('button', { name: 'rocket', exact: true }).click();
  await expect(replyEditable).toHaveText('Ship it 🚀');
  await expect(replyEditable).toBeFocused();

  // The unsent reply with the picked emoji survives closing and reopening the task.
  await drawer.locator('.ant-drawer-close').click();
  await expect(drawer).toHaveCount(0);
  const row = page.getByTestId('virtuoso-item-list').locator('[class~="group/row"]').filter({ hasText: taskName });
  await row.hover();
  await row.getByRole('button', { name: /Open$/ }).click();
  await thread.getByRole('button', { name: /Reply$/ }).click();
  await expect(replyEditable).toHaveText('Ship it 🚀');

  await replyComposer.getByRole('button', { name: 'Reply', exact: true }).click();
  await expect(replyEditable).toHaveText('');

  await page.reload();
  const view = await openThread(page, root.id);
  await expect(view.getByText('Ship it 🚀')).toBeVisible();
  // The posted reply leaves no draft behind.
  await expect(replyEditable).toHaveText('');
});

test('selected comment and description text is quoted into the composer', async ({ workspace, openAs }) => {
  const { owner, member } = workspace;
  const projectId = owner.seedProjectId;
  const taskName = 'Quote task';
  const taskId = await owner.api.createTask(projectId, taskName, { status: 'To Do' });
  const source = await owner.api.must<{ id: string }>('POST', '/api/v1/task-comments', {
    task_id: taskId,
    content: '<p>The budget was approved on Monday</p>',
    attachments: [],
  });
  const addComment = (content: string, extra: { parent_comment_id?: string; assignee_id?: string }) =>
    owner.api.must<{ id: string }>('POST', '/api/v1/task-comments', {
      task_id: taskId,
      content,
      attachments: [],
      ...extra,
    });
  await addComment('<p>Finance confirmed it</p>', { parent_comment_id: source.id });
  const assigned = await addComment('<p>Please check the totals</p>', { assignee_id: member.userId });
  await addComment('<p>The totals are in the sheet</p>', { parent_comment_id: assigned.id });
  await addComment(
    '<p>Before the block</p><details><summary>Block title</summary><p>HIDDEN body</p></details><p>After the block</p>',
    {},
  );

  const page = await openAs(owner);
  await page.goto(projectUrl(projectId, taskId));
  const drawer = drawerOf(page);
  await expect(drawer.getByRole('heading', { name: taskName })).toBeVisible();
  await setDescriptionInDrawer(page, 'Ship the report by Friday');

  const composer = drawer.locator('.task-comment-composer');
  const editable = composer.locator('.ProseMirror[contenteditable="true"]');
  const quoteButton = drawer.getByRole('button', { name: 'Quote', exact: true });

  // The hover bar of the comment gives way to the button, in ordinary comments, cards and replies.
  const expectQuoteOffered = async (text: string) => {
    const words = drawer.getByText(text);
    await words.hover();
    await expect(barOf(words)).toBeVisible();
    await words.click({ clickCount: 3 });
    await expect(quoteButton).toBeVisible();
    await expect(barOf(words)).toBeHidden();
    await expectUncovered(quoteButton);
    await page.keyboard.press('Escape');
    await expect(quoteButton).toHaveCount(0);
  };
  for (const text of ['The budget was approved on Monday', 'Please check the totals']) {
    await expectQuoteOffered(text);
  }
  for (const [rootId, text] of [
    [source.id, 'Finance confirmed it'],
    [assigned.id, 'The totals are in the sheet'],
  ]) {
    const view = await openThread(page, rootId);
    await expectQuoteOffered(text);
    // That Escape closed the button only.
    await expect(view).toBeVisible();
    // The quote of the reply goes into the composer of the thread.
    await view.getByText(text).click({ clickCount: 3 });
    await quoteButton.click();
    await expect(editable.locator('blockquote')).toContainText(text);
    await expect(editable).toBeFocused();
    await leaveThread(page);
    await expect(editable.locator('blockquote')).toHaveCount(0);
  }

  // A triple click on the last paragraph ends the selection past the footer of the comment.
  // Tab goes from the selection to the button.
  await drawer.getByText('The budget was approved on Monday').click({ clickCount: 3 });
  await expect(quoteButton).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(quoteButton).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(editable.locator('blockquote')).toContainText('The budget was approved on Monday');
  await expect(editable).toBeFocused();
  await page.keyboard.type('Agreed');

  const description = drawer.locator('.description-content');
  await description.getByText('Ship the report by Friday').selectText();
  await quoteButton.click();
  await expect(editable.locator('blockquote')).toHaveCount(2);
  await expect(editable.locator('blockquote').last()).toContainText('Task description');
  await expect(editable.locator('blockquote').last()).toContainText('Ship the report by Friday');
  await expect(editable).toBeFocused();

  // The quotes and an attached file are sent as one comment.
  await drawer
    .getByTestId('composer-file-input')
    .setInputFiles({ name: 'totals.txt', mimeType: 'text/plain', buffer: Buffer.from('totals') });
  await expect(composer.locator('.composer-file-chip')).toHaveCount(1);

  await drawer.getByRole('button', { name: 'Comment', exact: true }).click();
  const posted = drawer.locator('.comment-wrapper').filter({ hasText: 'Agreed' });
  await expect(posted.locator('blockquote')).toHaveCount(2);

  await page.reload();
  await expect(posted.locator('blockquote').first()).toContainText('The budget was approved on Monday');
  await expect(posted.locator('blockquote a')).toHaveAttribute('href', `/worklenz/c/${source.id}`);
  await expect(posted.getByRole('button', { name: 'Preview attachment totals.txt' })).toBeVisible();

  // A drag across a closed collapsible block quotes what is on screen.
  const after = drawer.getByText('After the block');
  await after.evaluate(node => node.scrollIntoView({ block: 'center', behavior: 'instant' }));
  const from = (await drawer.getByText('Before the block').boundingBox())!;
  const to = (await after.boundingBox())!;
  await page.mouse.move(from.x + 1, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width - 1, to.y + to.height / 2, { steps: 5 });
  await page.mouse.up();
  await quoteButton.click();
  await expect(editable.locator('blockquote')).toContainText('After the block');
  await expect(editable.locator('blockquote')).toContainText('Block title');
  await expect(editable.locator('blockquote')).not.toContainText('HIDDEN');
});

test('emoji is inserted into the composer, whose bar stays on one row at narrow widths', async ({
  workspace,
  openAs,
}) => {
  const { owner } = workspace;
  const projectId = owner.seedProjectId;
  const taskName = 'Composer emoji task';
  const taskId = await owner.api.createTask(projectId, taskName, { status: 'To Do' });

  // Routing does not see the requests of a page controlled by the service worker.
  const page = await openAs(owner, { serviceWorkers: 'block' });
  let isEmojiDataBlocked = true;
  await page.route(EMOJI_DATA_FILE, route => (isEmojiDataBlocked ? route.abort() : route.continue()));
  await page.goto(projectUrl(projectId, taskId));
  const drawer = drawerOf(page);
  await expect(drawer.getByRole('heading', { name: taskName })).toBeVisible();
  const composer = drawer.locator('.task-comment-composer');
  const editable = composer.locator('.ProseMirror[contenteditable="true"]');
  await editable.click();
  await page.keyboard.type('Great ');

  await composer.getByRole('button', { name: 'Insert emoji' }).click();
  await pickerSettled(page);
  await expect(pickerOf(page).getByRole('alert')).toContainText("Couldn't load emoji.");
  isEmojiDataBlocked = false;
  await pickerOf(page).getByRole('button', { name: 'Try Again' }).click();
  await expect(pickerOf(page).getByRole('textbox', { name: 'Search emoji' })).toBeEnabled();
  await pickerOf(page).getByRole('button', { name: /thumbs up/ }).first().click();
  await expect(editable).toHaveText('Great 👍');
  await expect(editable).toBeFocused();

  const toolbar = composer.getByRole('toolbar');
  for (const width of [720, 480, 420, 360, 320]) {
    await page.setViewportSize({ width, height: 800 });
    await editable.click();
    await expect
      .poll(async () => (await toolbar.boundingBox())?.height, { message: `one row at ${width}px` })
      .toBeLessThan(48);
    const overflow = await toolbar.evaluate(node => node.scrollWidth - node.clientWidth);
    expect(overflow, `no clipped actions at ${width}px`).toBeLessThanOrEqual(0);
  }

  // On a phone the picker is a bottom sheet.
  await composer.getByRole('button', { name: 'Insert emoji' }).click();
  await pickerSettled(page);
  await expect(page.locator('.emoji-picker-sheet .emoji-picker.is-sheet')).toBeVisible();
  await pickerOf(page).getByRole('button', { name: /^(🎉|party popper)$/ }).first().click();
  await expect(editable).toHaveText('Great 👍🎉');

  await drawer.getByRole('button', { name: 'Comment', exact: true }).click();
  await page.reload();
  await expect(drawer.locator('.comment-wrapper').filter({ hasText: 'Great 👍🎉' })).toBeVisible();
});

test('a quote opens the quoted reply and follows its deletion, also when posted from Markdown', async ({ workspace, openAs }) => {
  const { owner, member } = workspace;
  const projectId = owner.seedProjectId;
  const taskId = await owner.api.createTask(projectId, 'Quoted reply task', { status: 'To Do' });
  const addComment = (content: string, parentId?: string) =>
    owner.api.must<{ id: string }>('POST', '/api/v1/task-comments', {
      task_id: taskId,
      content,
      parent_comment_id: parentId,
      attachments: [],
    });
  const root = await addComment('<p>Release plan</p>');
  const first = await addComment('<p>First reply</p>', root.id);
  for (let index = 2; index <= 4; index += 1) await addComment(`<p>Reply ${index}</p>`, root.id);
  for (let index = 1; index <= 6; index += 1) await addComment(`<p>Status note ${index}</p>`);
  await addComment(
    `<blockquote><p><a href="/worklenz/c/${first.id}">Quoted author</a></p><p>First reply</p></blockquote><p>See above</p>`,
  );

  const page = await openAs(owner);
  await page.goto(projectUrl(projectId, taskId));
  const drawer = drawerOf(page);
  const reply = drawer.locator(`#comment-${first.id}`);
  const visual = drawer.locator('.comment-wrapper').filter({ hasText: 'See above' }).locator('blockquote');
  await expect(visual).toHaveCSS('opacity', '1');
  await expect(visual.locator('p').first()).toHaveCSS('margin-bottom', '0px');
  const visualHeight = (await visual.boundingBox())!.height;
  // The link opens the thread of the quoted reply.
  await drawer.getByRole('link', { name: 'Quoted author' }).click();
  const view = drawer.getByTestId('comment-thread-view');
  await expect(view).toHaveAttribute('data-thread-id', root.id);

  // The highlight is removed after the scroll has finished.
  await expect(reply).toHaveClass(/is-highlighted/);
  await expect(reply).not.toHaveClass(/is-highlighted/);
  await expect(reply).toBeInViewport();

  const composer = drawer.locator('.task-comment-composer');
  await composer.locator('.ProseMirror[contenteditable="true"]').click();
  await composer.getByRole('button', { name: 'Markdown', exact: true }).click();
  await reply.getByText('First reply').click({ clickCount: 3 });
  await drawer.getByRole('button', { name: 'Quote', exact: true }).click();
  await page.keyboard.type('From Markdown');
  await drawer.getByTestId('thread-composer').getByRole('button', { name: 'Reply', exact: true }).click();
  await page.reload();
  await openThread(page, root.id);

  // It looks like the Visual quote of the same words.
  const posted = view.locator('.comment-wrapper').filter({ hasText: 'From Markdown' }).locator('blockquote');
  await expect(posted.locator('a')).toHaveCSS('display', 'block');
  expect((await posted.boundingBox())!.height).toBe(visualHeight);

  await posted.locator('a').click();
  await expect(reply).toHaveClass(/is-highlighted/);
  await expect(reply).not.toHaveClass(/is-highlighted/);
  await expect(reply).toBeInViewport();
  expect(page.context().pages()).toHaveLength(1);

  await owner.api.must('DELETE', `/api/v1/task-comments/${first.id}/${taskId}`);
  await page.reload();
  await openThread(page, root.id);
  await expect(posted).toContainText('This message was deleted');
  await expect(posted).not.toContainText('First reply');

  // A quoted name stays text: posting mentions nobody, and neither does editing in Markdown. A quoted
  // link keeps its address, also with "@" or underscores in it or an underscore at its end. A link
  // typed in the editor shows its whole address, while a plain one from the API is shown without the
  // scheme. The empty anchor adds nothing to the quote.
  const typed = 'https://unpkg.com/@types/node/__tests__/package.json';
  const plain = 'https://unpkg.com/@types/react/__a__/index.d.ts';
  const underscored = 'https://example.com/file/d/1AbC_';
  const reader = (await member.api.session()).user as { team_member_id: string };
  await owner.api.must('POST', '/api/v1/task-comments', {
    task_id: taskId,
    content: `<p>@${member.name} please check the build <a name="install"></a>at <a href="${typed}">${typed}</a>, ${plain} and ${underscored} today</p>`,
    mentions: [{ team_member_id: reader.team_member_id, name: member.name }],
    attachments: [],
  });
  await page.reload();
  await expect(view).toHaveCount(0);
  const sentMentions = async (method: 'POST' | 'PUT') => {
    const request = await page.waitForRequest(
      sent =>
        sent.method() === method && /\/api\/v1\/task-comments(\/[0-9a-f-]{36})?$/.test(sent.url()),
    );
    return request.postDataJSON().mentions;
  };
  await composer.locator('.ProseMirror[contenteditable="true"]').click();
  await composer.getByRole('button', { name: 'Markdown', exact: true }).click();
  const named = drawer.locator('p').filter({ hasText: 'please check the build' }).first();
  await named.selectText();
  await drawer.getByRole('button', { name: 'Quote', exact: true }).click();
  await page.keyboard.type('Done');
  const posting = sentMentions('POST');
  await drawer.getByRole('button', { name: 'Comment', exact: true }).click();
  expect(await posting).toEqual([]);

  const own = drawer.locator('.comment-wrapper').filter({ hasText: 'Done' });
  await own.hover();
  await own.locator('.comment-hover-bar').getByRole('button', { name: 'edit' }).click();
  const editor = drawer.locator('.comment-edit-container');
  await editor.getByRole('button', { name: 'Markdown', exact: true }).click();
  await editor.getByRole('textbox').press('Control+End');
  await page.keyboard.type(' twice');
  const saving = sentMentions('PUT');
  await editor.getByRole('button', { name: 'Save', exact: true }).click();
  expect(await saving).toEqual([]);

  await composer.locator('.ProseMirror[contenteditable="true"], textarea').first().click();
  await composer.getByRole('button', { name: 'Visual', exact: true }).click();
  await named.selectText();
  await drawer.getByRole('button', { name: 'Quote', exact: true }).click();
  await page.keyboard.type('Copied in Visual');
  const copying = sentMentions('POST');
  await drawer.getByRole('button', { name: 'Comment', exact: true }).click();
  expect(await copying).toEqual([]);

  await page.reload();
  for (const text of ['Done twice', 'Copied in Visual']) {
    const comment = drawer.locator('.comment-wrapper').filter({ hasText: text });
    for (const link of [typed, plain, underscored]) {
      await expect(comment.locator(`blockquote a[href="${link}"]`)).toBeVisible();
    }
    const quoted = comment.locator('blockquote').filter({ hasText: 'please check the build' });
    await expect(quoted).not.toContainText('null');
  }
});

test('on a touch screen the comment actions fit and give way to Quote', async ({
  workspace,
  openAs,
}) => {
  const { owner, member } = workspace;
  const projectId = owner.seedProjectId;
  const taskId = await owner.api.createTask(projectId, 'Touch reactions task', { status: 'To Do' });
  const comment = await owner.api.must<{ id: string }>('POST', '/api/v1/task-comments', {
    task_id: taskId,
    content: '<p>Release is ready</p>',
    attachments: [],
  });
  const assigned = await owner.api.must<{ id: string }>('POST', '/api/v1/task-comments', {
    task_id: taskId,
    content: '<p>Please check the totals</p>',
    assignee_id: member.userId,
    attachments: [],
  });
  await owner.api.must('POST', '/api/v1/task-comments', {
    task_id: taskId,
    content: '<p>The totals are in the sheet</p>',
    parent_comment_id: assigned.id,
    attachments: [],
  });

  const page = await openAs(owner, {
    viewport: { width: 320, height: 640 },
    hasTouch: true,
    isMobile: true,
  });
  await page.goto(projectUrl(projectId, taskId));
  const card = drawerOf(page).locator(`#comment-${comment.id}`);
  const bar = card.locator('.comment-hover-bar');

  await expect(bar.locator('.comment-add-reaction')).toBeVisible();
  await expect(bar.locator('.quick-reactions')).toBeHidden();
  const box = (await bar.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(320);

  // The always visible bar leaves the author and the time of the comment readable.
  await card.evaluate(node => node.scrollIntoView({ block: 'center', behavior: 'instant' }));
  await expectUncovered(card.locator('.wl-comment-author'));
  await expectUncovered(card.locator('.wl-comment-time'));

  // A touch screen leaves the search field to the user: a tap has to focus it.
  await bar.locator('.comment-add-reaction').tap();
  await pickerSettled(page);
  const search = pickerOf(page).getByRole('textbox', { name: 'Search emoji' });
  await expect(search).toBeEnabled();
  await expect(search).not.toBeFocused();
  await search.tap();
  await expect(search).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(pickerOf(page)).toHaveCount(0);

  // Here the bars are always on screen, so they must not cover the button.
  const drawer = drawerOf(page);
  const quoteButton = drawer.getByRole('button', { name: 'Quote', exact: true });
  const expectQuoteUncovered = async (text: string) => {
    const words = drawer.getByText(text);
    // The drawer scrolls smoothly: without `instant` the positions below would be read on the way.
    await words.evaluate(node => node.scrollIntoView({ block: 'center', behavior: 'instant' }));
    const place = await words.boundingBox();
    await words.selectText();
    await expect(quoteButton).toBeVisible();
    await expect(barOf(words)).toBeHidden();
    await expectUncovered(quoteButton);
    // The hidden bar keeps its box: the selected text does not move under the finger.
    expect(await words.boundingBox()).toEqual(place);
  };
  await expectQuoteUncovered('Release is ready');
  await expectQuoteUncovered('Please check the totals');
  await drawer.locator(`.comment-thread[data-thread-id="${assigned.id}"] .wl-thread-pill`).tap();
  await expect(drawer.getByTestId('comment-thread-view')).toBeVisible();
  await expectQuoteUncovered('The totals are in the sheet');
  await quoteButton.tap();
  await expect(drawer.locator('.task-comment-composer .ProseMirror blockquote')).toContainText(
    'The totals are in the sheet',
  );

  // The bar of the thread composer, with its emoji button, fits too.
  const toolbar = drawer.getByTestId('thread-composer').getByRole('toolbar');
  await expect(toolbar.getByRole('button', { name: 'Insert emoji' })).toBeVisible();
  await expect
    .poll(() => toolbar.evaluate(node => node.scrollWidth - node.clientWidth), {
      message: 'no clipped actions',
    })
    .toBeLessThanOrEqual(0);
  await toolbar.evaluate(node => node.scrollIntoView({ block: 'center', behavior: 'instant' }));
  await expectUncovered(toolbar.getByRole('button', { name: 'Markdown', exact: true }));
});

// The pinned comment and the replies scroll in boxes of their own, which must not clip the button.
for (const [device, options] of [
  ['desktop', { viewport: { width: 1280, height: 800 } }],
  ['phone', { viewport: { width: 375, height: 667 }, hasTouch: true, isMobile: true }],
] as const) {
  test(`the quote button can be hit everywhere in a thread on a ${device}`, async ({ workspace, openAs }) => {
    const { owner } = workspace;
    const projectId = owner.seedProjectId;
    const taskId = await owner.api.createTask(projectId, 'Quote in thread task', { status: 'To Do' });
    const add = (content: string, parent_comment_id?: string) =>
      owner.api.must<{ id: string }>('POST', '/api/v1/task-comments', {
        task_id: taskId,
        content,
        attachments: [],
        parent_comment_id,
      });
    const short = await add('<p>Is the budget final?</p>');
    await add('<p>It is</p>', short.id);
    const long = await add('<p>First line of the plan</p><p>Second line of the plan</p><p>Third line of the plan</p>');
    for (let i = 1; i <= 12; i += 1) await add(`<p>Step number ${i}.</p>`, long.id);

    const page = await openAs(owner, options);
    await page.goto(projectUrl(projectId, taskId));
    const drawer = drawerOf(page);
    const quoteButton = drawer.getByRole('button', { name: 'Quote', exact: true });
    const editable = drawer.locator('.task-comment-composer .ProseMirror[contenteditable="true"]');
    const select = async (words: Locator) => {
      await words.click({ clickCount: 3 });
      await expect(quoteButton).toBeVisible();
      await expectUncovered(quoteButton);
    };
    const quote = async (text: string) => {
      await quoteButton.click();
      await expect(editable.locator('blockquote').last()).toContainText(text);
    };

    // A comment of one line, and the first line of a longer one.
    for (const [rootId, text] of [
      [short.id, 'Is the budget final?'],
      [long.id, 'First line of the plan'],
    ]) {
      const view = await openThread(page, rootId);
      await select(view.locator('.wl-thread-root').getByText(text));
      await quote(text);
      await leaveThread(page);
    }

    // A reply scrolled flush to the top of the list.
    const view = await openThread(page, long.id);
    const words = view.locator('.wl-thread-replies').getByText('Step number 5.');
    const scrollList = (by: number) =>
      view.locator('.wl-thread-replies').evaluate((list, distance) => {
        list.scrollTop += distance;
      }, by);
    const scrollWordsToTop = async () =>
      scrollList(
        await words.evaluate(
          (node) => node.getBoundingClientRect().top - node.closest('.wl-thread-replies')!.getBoundingClientRect().top,
        ),
      );
    await scrollWordsToTop();
    await select(words);
    // The button leaves with its line, and comes back with it.
    await scrollList(60);
    await expect(quoteButton).toBeHidden();
    await scrollList(-60);
    await expect(quoteButton).toBeVisible();
    await expectUncovered(quoteButton);
    await quote('Step number 5.');

    // Hidden, it takes no keys: Tab moves the focus on, and Esc leaves the thread.
    await select(words);
    // Clicking the words may have scrolled the list.
    await scrollWordsToTop();
    await scrollList(60);
    await expect(quoteButton).toBeHidden();
    const focused = await page.evaluateHandle(() => document.activeElement);
    await page.keyboard.press('Tab');
    expect(await focused.evaluate((node) => node === document.activeElement)).toBe(false);
    await page.keyboard.press('Escape');
    await expect(view).toBeHidden();
    await expect(drawer).toBeVisible();
  });
}
