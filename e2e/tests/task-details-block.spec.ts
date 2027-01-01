import { request as playwrightRequest } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { test, expect } from '../support/fixtures';
import type { Actor } from '../support/fixtures';
import { API_URL } from '../support/env';
import { contrast, drawerOf, expectFitsDrawer, projectUrl, reloadInTheme } from '../support/ui';

/**
 * Collapsible <details>/<summary> blocks created through the REST API with a service token:
 * they toggle by click and keyboard in the drawer, survive editing in the UI and a reload.
 */
const DESCRIPTION = [
  '<details>',
  '<summary>Build log</summary>',
  '',
  '**bold line**',
  '',
  '- first item',
  '',
  '```js',
  'const a = 1;',
  '',
  'const b = 2;',
  '```',
  '',
  '</details>',
  '',
  '<details open>',
  '<summary>See <a href="https://example.com/notes">notes</a></summary>',
  '',
  'Always visible at first',
  '',
  '</details>',
  '',
  // Long enough for the description view to be truncated.
  ...Array.from({ length: 14 }, (_, index) => `Filler paragraph ${index + 1}\n`),
  'Last paragraph',
].join('\n');

const COMMENT = [
  '<details>',
  '<summary>Comment log</summary>',
  '',
  '- **hidden** item',
  '',
  '</details>',
].join('\n');

/** A case for each way ordinary editing lost the content of a block, each in its own block. */
const EDITED_BLOCKS = [
  '<p>before</p>',
  '<details><summary>ab</summary><p>hidden one</p><p>hidden two</p></details>',
  '<p>post word</p>',
  '<details><summary>cd</summary><p>secret</p></details>',
  '<p>next line</p>',
  '<details><summary><h3>Release 2.0</h3></summary><p>release body</p></details>',
  '<p>Last paragraph</p>',
].join('');

/** The part of the editor instance, stored on its DOM node, that says where its caret is. */
type TiptapCaret = {
  state: { selection: { $from: { parentOffset: number; parent: { textContent: string } } } };
};

const caretOf = (editor: Locator) => () =>
  editor.evaluate(element => {
    const { $from } = (element as HTMLElement & { editor: TiptapCaret }).editor.state.selection;
    return `${$from.parentOffset}:${$from.parent.textContent}`;
  });

/** A task whose description is written through the REST API with a service token. */
async function createTaskByApi(owner: Actor, name: string, description: string, format: string) {
  const projectId = owner.seedProjectId;
  const taskId = await owner.api.createTask(projectId, name, { status: 'To Do' });
  const { token } = await owner.api.must<{ token: string }>('POST', '/api/v1/webhooks/tokens', {
    name: 'e2e details',
    scopes: ['read', 'write'],
  });
  const api = await playwrightRequest.newContext({
    baseURL: API_URL,
    extraHTTPHeaders: { authorization: `Bearer ${token}` },
  });
  const current = await owner.api.getTask(taskId, projectId);
  const priorities = await owner.api.priorityIds();
  const updated = await api.put(`/api/v1/tasks/${taskId}?inline=true`, {
    data: {
      id: taskId,
      project_id: projectId,
      name,
      description,
      format,
      status_id: current.status_id,
      priority_id: priorities.Low,
      assignees: [],
    },
  });
  expect(updated.ok(), await updated.text()).toBe(true);
  const storedDescription = async () =>
    (await owner.api.getTask(taskId, projectId)).description ?? '';
  return { api, projectId, taskId, storedDescription };
}

const block = (scope: Locator, summary: string) =>
  scope.locator('details').filter({ has: scope.page().locator('summary', { hasText: summary }) });

/** Click and keyboard (Enter and Space on the focused summary) both toggle the block. */
async function expectToggles(details: Locator, page: Page) {
  const summary = details.locator('summary');
  await expect(details).not.toHaveAttribute('open');
  await summary.click();
  await expect(details).toHaveAttribute('open');
  await summary.click();
  await expect(details).not.toHaveAttribute('open');
  await summary.focus();
  await page.keyboard.press('Enter');
  await expect(details).toHaveAttribute('open');
  await page.keyboard.press('Space');
  await expect(details).not.toHaveAttribute('open');
}

/** A closed block takes less room than an open one. */
async function expectShorterClosed(details: Locator) {
  const height = async () => (await details.boundingBox())!.height;
  await expect(details).not.toHaveAttribute('open');
  const closed = await height();
  await details.locator('summary').click();
  await expect.poll(height).toBeGreaterThan(closed);
  await details.locator('summary').click();
  await expect.poll(height).toBeCloseTo(closed, 0);
}

/** The border colour of a block, and the one its theme token gives there. */
function borderColors(details: Locator, token: string) {
  return details.evaluate((element, name) => {
    const probe = element.appendChild(document.createElement('span'));
    probe.style.color = `var(${name})`;
    const expected = getComputedStyle(probe).color;
    probe.remove();
    return { actual: getComputedStyle(element).borderTopColor, expected };
  }, token);
}

test('collapsible blocks from the API toggle, survive UI edits and a reload', async ({
  workspace,
  openAs,
}) => {
  const { owner } = workspace;
  const taskName = 'Collapsible blocks task';
  const { api, projectId, taskId, storedDescription } = await createTaskByApi(
    owner,
    taskName,
    DESCRIPTION,
    'markdown'
  );
  const commented = await api.post('/api/v1/task-comments', {
    data: { task_id: taskId, content: COMMENT, format: 'markdown', mentions: [], attachments: [] },
  });
  expect(commented.ok(), await commented.text()).toBe(true);

  const storedComment = async () => {
    const response = await api.get(`/api/v1/task-comments/${taskId}`);
    return (await response.json()).body[0].content as string;
  };
  expect(await storedDescription()).toContain('<details open>');
  expect(await storedDescription()).toContain('<strong>bold line</strong>');
  expect(await storedComment()).toContain('<summary>Comment log</summary>');
  expect(await storedComment()).not.toContain('</br>');

  // --- Read views -------------------------------------------------------------------------------
  const page = await openAs(owner);
  await page.goto(projectUrl(projectId, taskId));
  const drawer = drawerOf(page);
  await expect(drawer.getByRole('heading', { name: taskName })).toBeVisible();

  const description = drawer.locator('.description-content');
  const editorSave = drawer.locator('.description-editor-save-btn');
  const buildLog = block(description, 'Build log');
  await expect(drawer.locator('.description-read-more-btn')).toBeVisible();
  await expect(buildLog.getByText('bold line')).toBeHidden();
  await buildLog.locator('summary').click();
  await expect(buildLog.getByText('bold line')).toBeVisible();
  await expect(editorSave).toHaveCount(0);
  await buildLog.locator('summary').click();
  await expectToggles(buildLog, page);
  await expect(editorSave).toHaveCount(0);
  await expect(block(description, 'See notes')).toHaveAttribute('open');

  const comment = drawer.locator('.rich-comment-rendered');
  await expectToggles(block(comment, 'Comment log'), page);
  await expectShorterClosed(buildLog);
  await expectShorterClosed(block(comment, 'Comment log'));
  await expect(editorSave).toHaveCount(0);

  // --- Edit the description in the visual editor ------------------------------------------------
  const saveDescription = async (edit?: () => Promise<void>) => {
    await description.getByText('Last paragraph').click();
    await expect(editorSave).toBeVisible();
    await edit?.();
    await editorSave.click();
    await expect(editorSave).toHaveCount(0);
  };
  await saveDescription(async () => {
    const editor = drawer.locator('.description-editor-surface .ProseMirror');
    await expect(editor.locator('div[data-type="details"]')).toHaveCount(2);
    // Enter on the focused toggle opens the block and leaves the text at the caret alone.
    await editor.getByText('Last paragraph').click();
    const toggle = editor.locator('div[data-type="details"] > button').first();
    await toggle.focus();
    await page.keyboard.press('Enter');
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await editor.locator('div[data-type="details"] > button').first().click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await editor.getByText('Last paragraph').click();
    await page.keyboard.press('End');
    await page.keyboard.type(' edited');
  });
  await expect.poll(storedDescription).toContain('Last paragraph edited');
  const saved = await storedDescription();
  expect(saved).toMatch(/<details>\s*<summary>Build log<\/summary>/);
  expect(saved).toMatch(
    /<details open(="open"|="")?>\s*<summary>See <a [^>]*>notes<\/a><\/summary>/
  );
  expect(saved).toContain('const a = 1;\n\nconst b = 2;');
  expect(saved).not.toContain('<p></p>');

  await page.reload();
  await expect(drawer.getByRole('heading', { name: taskName })).toBeVisible();
  await expectToggles(block(description, 'Build log'), page);
  await expect(block(description, 'See notes')).toHaveAttribute('open');

  // A second save without changes leaves the stored HTML as it is.
  await saveDescription();
  await page.reload();
  await expect(description).toContainText('Last paragraph edited');
  expect(await storedDescription()).toBe(saved);

  // Text pasted into the title of a closed block leaves the caret after it.
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await drawer.locator('.description-read-more-btn').click();
  await saveDescription(async () => {
    const editor = drawer.locator('.description-editor-surface .ProseMirror');
    const title = editor.locator('summary', { hasText: 'Build log' });
    await title.click();
    await page.keyboard.press('End');
    await page.evaluate(() => navigator.clipboard.writeText(' from the nightly run'));
    await page.keyboard.press('ControlOrMeta+V');
    await page.keyboard.type(' today');
    await expect(title).toHaveText('Build log from the nightly run today');
    const toggle = editor.locator('div[data-type="details"] > button').first();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    // Closing a block around the caret still takes the caret out of the hidden text.
    await toggle.click();
    await editor.getByText('bold line').click();
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await page.keyboard.type('!');
    await expect(title).toHaveText('Build log from the nightly run today!');

    // Pasted lines stay in the title instead of splitting the block.
    await page.evaluate(() => navigator.clipboard.writeText(' first\nsecond\n'));
    await page.keyboard.press('ControlOrMeta+V');
    await expect(title).toHaveText('Build log from the nightly run today! first second');
    await expect(editor.locator('div[data-type="details"]')).toHaveCount(2);

    // Backspace after a block selects it as a whole, and the selection is visible.
    const notes = editor.locator('div[data-type="details"]').nth(1);
    await expect(notes).toHaveCSS('outline-style', 'none');
    await editor.getByText('Filler paragraph 1', { exact: true }).click();
    await page.keyboard.press('Home');
    // The editor learns of the new caret from `selectionchange`, which a busy browser delivers
    // late: a Backspace sent before that would still edit the title.
    await expect.poll(caretOf(editor)).toBe('0:Filler paragraph 1');
    await page.keyboard.press('Backspace');
    await expect(notes).toHaveCSS('outline-style', 'solid');
    await page.keyboard.press('ArrowRight');
    await expect(notes).toHaveCSS('outline-style', 'none');

    // The browser targets a copy of the whole text at the first toggle button: the editor still
    // has to write the clipboard itself, or the hidden body of the closed block is left out.
    await page.keyboard.press('ControlOrMeta+A');
    await page.keyboard.press('ControlOrMeta+C');
    const copied = await page.evaluate(async () => {
      const [item] = await navigator.clipboard.read();
      return (await item.getType('text/html')).text();
    });
    expect(copied).toContain('const b = 2;');
  });
  await expect
    .poll(storedDescription)
    .toContain('<summary>Build log from the nightly run today! first second</summary>');

  // --- Edit the comment -------------------------------------------------------------------------
  // A paragraph copied whole from the composer carries no line break, yet it is not inline content.
  const composer = drawer.locator('.task-comment-composer .ProseMirror[contenteditable="true"]');
  await composer.click();
  await page.keyboard.type('Release notes');
  await page.keyboard.press('ControlOrMeta+A');
  await page.keyboard.press('ControlOrMeta+C');
  await page.keyboard.press('Backspace');
  const bubble = drawer.locator('.comment-wrapper').filter({ hasText: 'Comment log' });
  await bubble.hover();
  await bubble.getByRole('img', { name: 'edit' }).click();
  const commentEditor = drawer.locator('.comment-edit-input .ProseMirror[contenteditable="true"]');
  await commentEditor.locator('div[data-type="details"] summary').click();
  await page.keyboard.press('End');
  await page.keyboard.type(' edited ');
  await page.keyboard.press('ControlOrMeta+V');
  // A line that starts like a numbered item must not become a list.
  await page.evaluate(() => navigator.clipboard.writeText('1. Prepare'));
  await page.keyboard.press('ControlOrMeta+V');
  await page.evaluate(() => navigator.clipboard.writeText(' and\nchecked\n'));
  await page.keyboard.press('ControlOrMeta+V');
  await drawer
    .locator('.comment-edit-actions')
    .getByRole('button', { name: 'Save', exact: true })
    .click();
  await expect
    .poll(storedComment)
    .toContain('<summary>Comment log edited Release notes1. Prepare and checked</summary>');
  expect(await storedComment()).toContain('<strong>hidden</strong>');

  await page.reload();
  await expectToggles(block(comment, 'Comment log edited'), page);

  // --- Dark theme and phone ---------------------------------------------------------------------
  const blocks = [
    { details: buildLog, token: '--de-border' },
    { details: block(comment, 'Comment log edited'), token: '--rce-border' },
  ];
  const lightBorders: string[] = [];
  for (const { details, token } of blocks) {
    await expect(details).toBeVisible();
    lightBorders.push((await borderColors(details, token)).actual);
  }
  await reloadInTheme(page, 'dark');
  for (const [index, { details, token }] of blocks.entries()) {
    await expect(details).toBeVisible();
    await expect
      .poll(async () => {
        const { actual, expected } = await borderColors(details, token);
        return actual === expected && actual !== lightBorders[index];
      }, { message: `border follows ${token} in the dark theme` })
      .toBe(true);
    await expect.poll(() => contrast(details.locator('summary'))).toBeGreaterThanOrEqual(4.5);
  }

  await page.setViewportSize({ width: 375, height: 812 });
  await page.reload();
  for (const { details } of blocks) {
    await expectShorterClosed(details);
    await details.locator('summary').click();
    await expect(details).toHaveAttribute('open');
    await expectFitsDrawer(page, [details], 'open block at 375px');
    await details.locator('summary').click();
    await expect(details).not.toHaveAttribute('open');
  }

  await api.dispose();
});

test('editing around closed blocks keeps their titles and hidden text', async ({
  workspace,
  openAs,
}) => {
  const { owner } = workspace;
  const { api, projectId, taskId, storedDescription } = await createTaskByApi(
    owner,
    'Edited blocks task',
    EDITED_BLOCKS,
    'html'
  );
  const page = await openAs(owner);
  await page.goto(projectUrl(projectId, taskId));
  const drawer = drawerOf(page);
  // A truncated description takes clicks on its wrapper, not on the text.
  const openEditor = () =>
    drawer.locator('.description-editor-preview').click({ position: { x: 5, y: 5 } });
  await openEditor();
  const editor = drawer.locator('.description-editor-surface .ProseMirror');
  const putCaret = async (title: string, key: 'Home' | 'End') => {
    await editor.locator('summary', { hasText: title }).click();
    await page.keyboard.press(key);
    await expect.poll(caretOf(editor)).toBe(`${key === 'Home' ? 0 : title.length}:${title}`);
  };

  // Delete repeated from the start of a title stops when the title is empty.
  await putCaret('ab', 'Home');
  for (let press = 0; press < 4; press++) await page.keyboard.press('Delete');
  // A selection that leaves a closed title shows nothing, so Delete must not remove anything.
  await putCaret('cd', 'End');
  await page.keyboard.press('Shift+ArrowRight');
  await page.keyboard.press('Delete');
  // A heading written inside a title survives an edit elsewhere.
  await editor.getByText('Last paragraph').click();
  await page.keyboard.press('End');
  // Keys typed before the editor learns of the caret still land in the closed title.
  await expect.poll(caretOf(editor)).toBe('14:Last paragraph');
  await page.keyboard.type(' edited');
  await drawer.locator('.description-editor-save-btn').click();

  await expect.poll(storedDescription).toContain('Last paragraph edited');
  const stored = await storedDescription();
  expect
    .soft(stored)
    .toMatch(
      /<summary><\/summary>\s*<div>\s*<p>hidden one<\/p>\s*<p>hidden two<\/p>\s*<\/div>\s*<\/details>\s*<p>post word<\/p>/
    );
  expect
    .soft(stored)
    .toMatch(
      /<summary>cd<\/summary>\s*<div>\s*<p>secret<\/p>\s*<\/div>\s*<\/details>\s*<p>next line<\/p>/
    );
  expect
    .soft(stored)
    .toMatch(/<summary>Release 2\.0<\/summary>\s*<div>\s*<p>release body<\/p>\s*<\/div>/);

  // A key pressed on a focused toggle must not change the page behind the document's back.
  await openEditor();
  await editor.getByText('Last paragraph edited').click();
  await page.keyboard.press('Home');
  await expect.poll(caretOf(editor)).toBe('0:Last paragraph edited');
  // Backspace after a closed block selects it.
  await page.keyboard.press('Backspace');
  const toggle = editor.locator('div[data-type="details"] > button').last();
  await toggle.focus();
  await page.keyboard.press('Delete');
  await page.keyboard.press('x');
  await expect(toggle).toHaveText('');
  await expect(editor.locator('summary')).toHaveText(['', 'cd', 'Release 2.0']);

  await api.dispose();
});
