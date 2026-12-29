import type { Locator, Page } from '@playwright/test';
import { test, expect } from '../support/fixtures';
import { addLabelInDrawer, assignInDrawer, drawerOf, projectUrl, setDrawerPriority } from '../support/ui';

/**
 * Resizable task drawer: the handle on the left edge changes the width within [420px, min(85vw, 1200px)],
 * the width is persisted (localStorage), a double-click resets it, a narrow viewport is full width without
 * a handle, and the collapsed Details chip bar re-fits while the drawer is resized.
 */

const STORAGE_KEY = 'worklenz.taskDrawer.width';
const VIEWPORT = { width: 1280, height: 800 };
const DEFAULT_WIDTH = 720;
const MIN_WIDTH = 420;
// min(85vw, 1200px) at a 1280px viewport.
const MAX_WIDTH = Math.floor(VIEWPORT.width * 0.85);

const panelOf = (page: Page) => drawerOf(page).locator('.ant-drawer-content-wrapper');
const handleOf = (page: Page) => drawerOf(page).getByRole('separator', { name: 'Resize task drawer' });
const storedWidth = (page: Page) => page.evaluate((key) => window.localStorage.getItem(key), STORAGE_KEY);

async function widthOf(locator: Locator): Promise<number> {
  const box = await locator.boundingBox();
  if (!box) throw new Error('element has no bounding box');
  return box.width;
}

/** The open animation moves the panel with a transform only, but poll anyway: the width settles after render. */
async function expectPanelWidth(page: Page, expected: number): Promise<void> {
  await expect.poll(() => widthOf(panelOf(page)), { message: `drawer width should be ${expected}px` }).toBeGreaterThanOrEqual(expected - 1);
  await expect.poll(() => widthOf(panelOf(page))).toBeLessThanOrEqual(expected + 1);
}

/** Drags the handle so that the drawer gets `targetWidth` (the drawer is anchored to the right edge). */
async function dragTo(page: Page, targetWidth: number): Promise<void> {
  const box = await handleOf(page).boundingBox();
  if (!box) throw new Error('resize handle has no bounding box');
  const startX = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(startX, y);
  await page.mouse.down();
  await page.mouse.move(VIEWPORT.width - targetWidth, y, { steps: 10 });
  await page.mouse.up();
}

async function openTaskDrawer(page: Page, projectId: string, taskId: string, taskName: string): Promise<void> {
  await page.goto(projectUrl(projectId, taskId));
  await expect(drawerOf(page).getByRole('heading', { name: taskName })).toBeVisible();
  await expect(handleOf(page)).toBeVisible();
}

test('drag, clamp, persist, keyboard and double-click reset', async ({ createActor, openAs }) => {
  const owner = await createActor('owner');
  const projectId = owner.seedProjectId;
  const taskName = 'Drawer resize task';
  const taskId = await owner.api.createTask(projectId, taskName, { status: 'To Do' });

  const page = await openAs(owner, { viewport: VIEWPORT });
  await openTaskDrawer(page, projectId, taskId, taskName);
  const drawer = drawerOf(page);
  const handle = handleOf(page);

  await test.step('starts at the default width, the handle has the resize cursor and separator semantics', async () => {
    await expectPanelWidth(page, DEFAULT_WIDTH);
    await expect(handle).toHaveCSS('cursor', 'col-resize');
    await expect(handle).toHaveAttribute('aria-orientation', 'vertical');
    await expect(handle).toHaveAttribute('aria-valuemin', String(MIN_WIDTH));
    await expect(handle).toHaveAttribute('aria-valuemax', String(MAX_WIDTH));
    await expect(handle).toHaveAttribute('aria-valuenow', String(DEFAULT_WIDTH));
    expect(await storedWidth(page)).toBeNull();
  });

  await test.step('dragging resizes the drawer, selects no text and writes the width on release only', async () => {
    const box = (await handle.boundingBox())!;
    const y = box.y + box.height / 2;
    await page.mouse.move(box.x + box.width / 2, y);
    await page.mouse.down();
    await page.mouse.move(VIEWPORT.width - 600, y, { steps: 8 });

    // While dragging: no text selection, resize cursor everywhere, nothing stored yet.
    await expectPanelWidth(page, 600);
    const bodyStyle = await page.evaluate(() => ({ userSelect: document.body.style.userSelect, cursor: document.body.style.cursor }));
    expect(bodyStyle).toEqual({ userSelect: 'none', cursor: 'col-resize' });
    expect(await storedWidth(page)).toBeNull();

    await page.mouse.up();
    expect(await page.evaluate(() => ({ userSelect: document.body.style.userSelect, cursor: document.body.style.cursor }))).toEqual({
      userSelect: '',
      cursor: '',
    });
    expect(await page.evaluate(() => window.getSelection()?.toString() ?? '')).toBe('');
    await expectPanelWidth(page, 600);
    expect(await storedWidth(page)).toBe('600');
    await expect(handle).toHaveAttribute('aria-valuenow', '600');
    // The handle is not a close action: the drawer is still open.
    await expect(drawer.getByRole('heading', { name: taskName })).toBeVisible();
  });

  await test.step('the width is clamped at both ends', async () => {
    await dragTo(page, VIEWPORT.width); // pointer at x = 0: far past the maximum
    await expectPanelWidth(page, MAX_WIDTH);
    expect(await storedWidth(page)).toBe(String(MAX_WIDTH));

    await dragTo(page, 10); // pointer near the right edge: far below the minimum
    await expectPanelWidth(page, MIN_WIDTH);
    expect(await storedWidth(page)).toBe(String(MIN_WIDTH));
  });

  await test.step('keyboard: arrows change the width by 16px (Shift 64px) and persist', async () => {
    await dragTo(page, 600);
    await expectPanelWidth(page, 600);
    await handle.focus();
    await page.keyboard.press('ArrowLeft');
    await expectPanelWidth(page, 616);
    await page.keyboard.press('Shift+ArrowRight');
    await expectPanelWidth(page, 552);
    expect(await storedWidth(page)).toBe('552');
  });

  await test.step('the width survives a reload', async () => {
    await dragTo(page, 640);
    await expectPanelWidth(page, 640);
    await page.reload();
    await expect(drawer.getByRole('heading', { name: taskName })).toBeVisible();
    await expectPanelWidth(page, 640);
    await expect(handle).toHaveAttribute('aria-valuenow', '640');
  });

  await test.step('the width survives closing and reopening the drawer', async () => {
    await drawer.locator('.ant-drawer-close').click();
    await expect(page.locator('.ant-drawer-open')).toHaveCount(0);

    const row = page.locator(`[data-task-id="${taskId}"]`);
    await expect(row).toBeVisible();
    await row.locator('[data-column-id="title"]').hover();
    await row.getByRole('button', { name: 'Open' }).click();
    await expect(drawerOf(page).getByRole('heading', { name: taskName })).toBeVisible();
    await expectPanelWidth(page, 640);
  });

  await test.step('double-click on the handle resets the width and clears the stored value', async () => {
    await handleOf(page).dblclick();
    await expectPanelWidth(page, DEFAULT_WIDTH);
    await expect.poll(() => storedWidth(page)).toBeNull();
    await expect(drawerOf(page).getByRole('heading', { name: taskName })).toBeVisible();
  });

  await test.step('a corrupt or out-of-range stored value falls back to the default', async () => {
    for (const corrupt of ['not-a-number', '99999', '-5', '12']) {
      await page.evaluate(([key, value]) => window.localStorage.setItem(key, value), [STORAGE_KEY, corrupt]);
      await page.reload();
      await expect(drawerOf(page).getByRole('heading', { name: taskName })).toBeVisible();
      await expectPanelWidth(page, DEFAULT_WIDTH);
    }
  });
});

test('a viewport narrower than 480px gets a full-width drawer without a handle', async ({ createActor, openAs }) => {
  const owner = await createActor('owner');
  const taskName = 'Drawer resize narrow task';
  const taskId = await owner.api.createTask(owner.seedProjectId, taskName, { status: 'To Do' });

  const page = await openAs(owner, { viewport: { width: 400, height: 800 } });
  // Even a stored width must not apply on a narrow viewport.
  await page.addInitScript(([key, value]) => window.localStorage.setItem(key, value), [STORAGE_KEY, '900']);
  await page.goto(projectUrl(owner.seedProjectId, taskId));
  await expect(drawerOf(page).getByRole('heading', { name: taskName })).toBeVisible();
  await expectPanelWidth(page, 400);
  await expect(handleOf(page)).toHaveCount(0);
});

for (const theme of ['light', 'dark'] as const) {
  test(`${theme} theme: the Details chips stay beside the heading while the drawer is resized`, async ({ workspace, openAs }) => {
    const { owner, member } = workspace;
    const projectId = owner.seedProjectId;
    const taskName = `Drawer resize chips ${theme}`;
    const taskId = await owner.api.createTask(projectId, taskName, { status: 'To Do' });

    const page = await openAs(owner, { viewport: VIEWPORT });
    await page.addInitScript((value) => window.localStorage.setItem('theme', value), theme);
    await openTaskDrawer(page, projectId, taskId, taskName);
    await expect(page.locator('body')).toHaveAttribute('data-theme', theme);

    // Several set fields => several chips in the collapsed Details bar.
    await setDrawerPriority(page, 'High');
    await assignInDrawer(page, member.name);
    await addLabelInDrawer(page, 'resize-chip-label');
    await addLabelInDrawer(page, 'another-long-resize-label');
    await page.reload(); // Details is collapsed again on every task open
    await expect(drawerOf(page).getByRole('heading', { name: taskName })).toBeVisible();

    const toggle = drawerOf(page).locator('.wl-details-toggle');
    const bar = drawerOf(page).locator('.wl-task-details--summary');
    const chips = drawerOf(page).locator('.wl-details-field[data-details-set="true"]');
    await expect(bar).toBeVisible();
    await expect(chips.first()).toBeVisible();

    const expectChipsBesideHeading = async (label: string): Promise<void> => {
      const heading = (await toggle.boundingBox())!;
      const first = (await chips.first().boundingBox())!;
      expect(Math.abs(first.y + first.height / 2 - (heading.y + heading.height / 2)), `${label}: first chip is not on the heading row`).toBeLessThanOrEqual(1);
      expect(first.x, `${label}: first chip is not to the right of the heading`).toBeGreaterThanOrEqual(heading.x + heading.width - 1);
      const metrics = await bar.evaluate((element) => ({ scrollWidth: element.scrollWidth, clientWidth: element.clientWidth }));
      expect(metrics.scrollWidth, `${label}: chips overflow horizontally`).toBeLessThanOrEqual(metrics.clientWidth + 1);
      const drawerMetrics = await panelOf(page).evaluate((element) => ({ scrollWidth: element.scrollWidth, clientWidth: element.clientWidth }));
      expect(drawerMetrics.scrollWidth, `${label}: drawer overflows horizontally`).toBeLessThanOrEqual(drawerMetrics.clientWidth + 1);
    };

    await dragTo(page, MAX_WIDTH);
    await expectPanelWidth(page, MAX_WIDTH);
    await expectChipsBesideHeading('maximum width');

    await dragTo(page, MIN_WIDTH);
    await expectPanelWidth(page, MIN_WIDTH);
    await expectChipsBesideHeading('420px');

    // The hover highlight comes from the antd primary token (works in Light and Dark).
    await handleOf(page).hover();
    await expect.poll(() => handleOf(page).evaluate((element) => getComputedStyle(element).backgroundColor)).not.toBe('rgba(0, 0, 0, 0)');
  });
}
