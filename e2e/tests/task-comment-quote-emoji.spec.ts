import type { Locator, Page } from '@playwright/test';
import { test, expect } from '../support/fixtures';
import { drawerOf, projectUrl, setDescriptionInDrawer } from '../support/ui';

/**
 * Task drawer comments without a Reply control: existing replies stay readable, selected text of a
 * comment or of the description is quoted into the composer, and the emoji picker serves both
 * reactions and the composer.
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

test('existing replies stay readable and a reaction from the picker survives a reload', async ({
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
  await expect(drawer.getByText('Notes are attached')).toBeVisible();
  const card = drawer.locator(`#comment-${root.id}`);

  await card.getByText('Release is ready').hover();
  await expect(card.locator('.comment-add-reaction').first()).toBeVisible();
  await expect(drawer.getByRole('button', { name: 'Reply', exact: true })).toHaveCount(0);
  expect(emojiDataRequests).toEqual([]);

  await card.locator('.comment-add-reaction').first().click();
  await pickerSettled(page);
  const search = pickerOf(page).getByRole('textbox', { name: 'Search emoji' });
  await expect(search).toBeFocused();
  await search.fill('rocket');
  await pickerOf(page).getByRole('button', { name: 'rocket', exact: true }).click();
  await expect(reactionOf(card, '🚀')).toHaveAttribute('aria-pressed', 'true');

  await page.reload();
  await expect(reactionOf(card, '🚀')).toHaveText(/1/);

  // One reaction per person: a named one replaces the emoji and is stored under its key.
  await card.getByRole('button', { name: 'Add reaction' }).last().click();
  await pickerSettled(page);
  await pickerOf(page).getByRole('button', { name: 'red heart' }).first().click();
  await expect(reactionOf(card, '❤️')).toHaveAttribute('aria-pressed', 'true');
  await expect(reactionOf(card, '🚀')).toHaveCount(0);

  await page.reload();
  await expect(reactionOf(card, '❤️')).toHaveText(/1/);
});

test('selected comment and description text is quoted into the composer', async ({ workspace, openAs }) => {
  const { owner } = workspace;
  const projectId = owner.seedProjectId;
  const taskName = 'Quote task';
  const taskId = await owner.api.createTask(projectId, taskName, { status: 'To Do' });
  const source = await owner.api.must<{ id: string }>('POST', '/api/v1/task-comments', {
    task_id: taskId,
    content: '<p>The budget was approved on Monday</p>',
    attachments: [],
  });

  const page = await openAs(owner);
  await page.goto(projectUrl(projectId, taskId));
  const drawer = drawerOf(page);
  await expect(drawer.getByRole('heading', { name: taskName })).toBeVisible();
  await setDescriptionInDrawer(page, 'Ship the report by Friday');

  const composer = drawer.locator('.task-comment-composer');
  const editable = composer.locator('.ProseMirror[contenteditable="true"]');
  const quoteButton = drawer.getByRole('button', { name: 'Quote', exact: true });

  // A triple click on the last paragraph ends the selection past the footer of the comment.
  await drawer.getByText('The budget was approved on Monday').click({ clickCount: 3 });
  await quoteButton.click();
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

  await drawer.getByRole('button', { name: 'Comment', exact: true }).click();
  const posted = drawer.locator('.comment-wrapper').filter({ hasText: 'Agreed' });
  await expect(posted.locator('blockquote')).toHaveCount(2);

  await page.reload();
  await expect(posted.locator('blockquote').first()).toContainText('The budget was approved on Monday');
  await expect(posted.locator('blockquote a')).toHaveAttribute('href', `/worklenz/c/${source.id}`);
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

test('the author of a quote opens the quoted reply', async ({ workspace, openAs }) => {
  const { owner } = workspace;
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
  await drawer.getByRole('link', { name: 'Quoted author' }).click();

  // The highlight is removed after the scroll has finished.
  await expect(reply).toHaveAttribute('style', /rgba/);
  await expect(reply).not.toHaveAttribute('style', /rgba/);
  await expect(reply).toBeInViewport();
});

test('on a touch screen the comment actions fit and the reactions are in the picker', async ({
  workspace,
  openAs,
}) => {
  const { owner } = workspace;
  const projectId = owner.seedProjectId;
  const taskId = await owner.api.createTask(projectId, 'Touch reactions task', { status: 'To Do' });
  const comment = await owner.api.must<{ id: string }>('POST', '/api/v1/task-comments', {
    task_id: taskId,
    content: '<p>Release is ready</p>',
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
});
