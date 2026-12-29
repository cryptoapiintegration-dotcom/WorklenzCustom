import type { Page } from '@playwright/test';
import { test, expect } from '../support/fixtures';
import { detailsToggleOf, drawerOf, openedDropdown, projectUrl, setDrawerPriority } from '../support/ui';

/**
 * Task drawer UX (TAS-118): one-step close at any subtask depth, a separate Back to parent,
 * and the Priority chip in the collapsed Details bar on the very first render.
 */
/** WCAG contrast of an element's text against the nearest opaque background. */
function contrastRatio(element: Element): number {
  const channels = (color: string) => color.match(/[\d.]+/g)!.map(Number);
  const luminance = (rgb: number[]) => {
    const [r, g, b] = rgb.slice(0, 3).map((value) => {
      const c = value / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  let node: Element | null = element;
  let background = [255, 255, 255];
  while (node) {
    const color = channels(getComputedStyle(node).backgroundColor);
    if (color[3] !== 0) {
      background = color;
      break;
    }
    node = node.parentElement;
  }
  const [light, dark] = [luminance(channels(getComputedStyle(element).color)), luminance(background)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

test.describe('task drawer UX', () => {
  async function seedNestedTasks(owner: { api: any; seedProjectId: string }) {
    const projectId = owner.seedProjectId;
    const rootId = await owner.api.createTask(projectId, 'Root task', { status: 'To Do' });
    const childId = await owner.api.createTask(projectId, 'Child task', { status: 'To Do', parentTaskId: rootId });
    const grandchildId = await owner.api.createTask(projectId, 'Grandchild task', {
      status: 'To Do',
      parentTaskId: childId,
    });
    return { projectId, rootId, childId, grandchildId };
  }

  async function openNested(page: Page, projectId: string, grandchildId: string) {
    await page.goto(projectUrl(projectId, grandchildId));
    await expect(drawerOf(page).getByRole('heading', { name: 'Grandchild task' })).toBeVisible();
  }

  test('X, backdrop click and Esc close the whole drawer from a nested subtask', async ({ workspace, openAs }) => {
    const { owner } = workspace;
    const { projectId, grandchildId } = await seedNestedTasks(owner);
    const page = await openAs(owner);
    const drawer = drawerOf(page);

    // X: one click closes everything, even three levels deep.
    await openNested(page, projectId, grandchildId);
    await drawer.locator('.ant-drawer-close').click();
    await expect(drawer).toHaveCount(0);

    // Backdrop click.
    await openNested(page, projectId, grandchildId);
    await page.locator('.ant-drawer-mask').click({ position: { x: 5, y: 200 } });
    await expect(drawer).toHaveCount(0);

    // Esc.
    await openNested(page, projectId, grandchildId);
    await page.keyboard.press('Escape');
    await expect(drawer).toHaveCount(0);
  });

  test('Back goes up exactly one level and the drawer stays open', async ({ workspace, openAs }) => {
    const { owner } = workspace;
    const { projectId, grandchildId } = await seedNestedTasks(owner);
    const page = await openAs(owner);
    const drawer = drawerOf(page);

    await openNested(page, projectId, grandchildId);
    await drawer.getByTestId('task-drawer-back').click();
    await expect(drawer.getByRole('heading', { name: 'Child task' })).toBeVisible();
    await drawer.getByTestId('task-drawer-back').click();
    await expect(drawer.getByRole('heading', { name: 'Root task' })).toBeVisible();
    // A top-level task has nothing to go back to.
    await expect(drawer.getByTestId('task-drawer-back')).toHaveCount(0);
    await expect(drawer).toHaveCount(1);
  });

  test('the collapsed Details bar shows a chip for a chosen priority on first render, and none without one', async ({
    workspace,
    openAs,
  }) => {
    const { owner } = workspace;
    const projectId = owner.seedProjectId;
    const highId = await owner.api.createTask(projectId, 'High priority task', { status: 'To Do', priority: 'High' });
    const unsetId = await owner.api.createTask(projectId, 'Unprioritised task', { status: 'To Do' });
    const page = await openAs(owner);
    const drawer = drawerOf(page);
    const chip = (name: string) => drawer.locator('.wl-details-body .wl-chip__text', { hasText: name });

    // Direct URL: the drawer opens with the task already selected, Details stays collapsed.
    await page.goto(projectUrl(projectId, highId));
    await expect(drawer.getByRole('heading', { name: 'High priority task' })).toBeVisible();
    await expect(detailsToggleOf(page)).toHaveAttribute('aria-expanded', 'false');
    await expect(chip('High')).toBeVisible();

    // Nobody chose a priority: it stays "No priority" and gets no chip.
    await page.goto(projectUrl(projectId, unsetId));
    await expect(drawer.getByRole('heading', { name: 'Unprioritised task' })).toBeVisible();
    await expect(detailsToggleOf(page)).toHaveAttribute('aria-expanded', 'false');
    await expect(
      drawer.locator('.wl-details-body .wl-chip__text', { hasText: /Medium|No priority/ }).filter({ visible: true }),
    ).toHaveCount(0);
    expect((await owner.api.getTask(unsetId, projectId)).priority_id).toBeNull();
  });

  test('priority is set and cleared from the drawer and the task moves between priority groups', async ({
    workspace,
    openAs,
  }) => {
    const { owner } = workspace;
    const projectId = owner.seedProjectId;
    const taskId = await owner.api.createTask(projectId, 'Triage me', { status: 'To Do' });
    const page = await openAs(owner);
    const drawer = drawerOf(page);
    const storedPriority = async () => (await owner.api.getTask(taskId, projectId)).priority_id;

    // Group the list by priority: the header behind the drawer shows each group's task count.
    const header = (name: string) =>
      page.locator('div.flex.items-center', { hasText: new RegExp(`^${name}\\(\\d+\\)$`) }).first();
    const countOf = async (name: string) => Number(/\((\d+)\)/.exec((await header(name).textContent()) ?? '')?.[1]);

    await page.goto(projectUrl(projectId));
    await page.getByRole('button', { name: /Group by/ }).click();
    // The choice is saved to the server after a debounce; leaving the page earlier loses it.
    const saved = page.waitForResponse((response) => response.url().includes('/update-pinned-view') && response.ok());
    await page.locator('button.w-full', { hasText: 'Priority' }).click();
    await saved;
    await expect(header('No priority')).toBeVisible();
    await page.goto(projectUrl(projectId, taskId));
    await expect(drawer.getByRole('heading', { name: 'Triage me' })).toBeVisible();
    await expect(header('No priority')).toBeVisible();
    const unprioritised = await countOf('No priority');
    const high = await countOf('High');

    await setDrawerPriority(page, 'High');
    await expect.poll(storedPriority).not.toBeNull();
    await expect.poll(() => countOf('High')).toBe(high + 1);
    await expect.poll(() => countOf('No priority')).toBe(unprioritised - 1);

    await setDrawerPriority(page, 'No priority');
    await expect.poll(storedPriority).toBeNull();
    await expect.poll(() => countOf('High')).toBe(high);
    await expect.poll(() => countOf('No priority')).toBe(unprioritised);

    // "Move to" opened near the bottom of the window must still show every group.
    await page.goto(projectUrl(projectId));
    await page.locator(`[data-task-id="${taskId}"]`).getByText('Triage me').click({ button: 'right' });
    const moveTo = page.locator('button[aria-haspopup="true"]', { hasText: 'Move to' });
    const { y } = (await moveTo.boundingBox())!;
    await page.setViewportSize({ width: 1280, height: Math.ceil(y) + 80 });
    await moveTo.hover();
    await expect.soft(page.getByRole('listitem').getByRole('button', { name: 'No priority' })).toBeInViewport({ ratio: 1 });
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto(projectUrl(projectId, taskId));

    // Both survive a reload: the drawer says "No priority", not a default.
    await page.reload();
    await expect(drawer.getByRole('heading', { name: 'Triage me' })).toBeVisible();
    await detailsToggleOf(page).click();
    await expect(drawer.locator('.wl-details-body').getByTitle('No priority')).toBeVisible();

    // UI regressions of "No priority". Soft assertions: one run reports every broken place.
    await test.step('Board filter offers "No priority" and "Select all" keeps such tasks', async () => {
      await page.goto(`/worklenz/projects/${projectId}?tab=board&pinned_tab=tasks-list`);
      await expect(page.getByText('Triage me')).toBeVisible();
      await page.getByRole('button', { name: 'Filters', exact: true }).click();
      await page.locator('button[aria-expanded]', { hasText: /^Priority/ }).click();
      const options = page.getByRole('group', { name: 'Priority' });
      await expect(options).toBeVisible();
      await expect.soft(options.getByText('No priority')).toBeVisible({ timeout: 2_000 });
      const filtered = page.waitForResponse((response) => /\/tasks\/list\/v3\/.*priorities=[^&]/.test(response.url()));
      await page.getByRole('button', { name: 'Select all' }).click();
      expect.soft(await (await filtered).text()).toContain(taskId);
    });

    await test.step('Roadmap "No priority" group is readable in the light theme', async () => {
      await page.goto(`/worklenz/projects/${projectId}?tab=roadmap&pinned_tab=tasks-list`);
      await page.getByText('View by').locator('..').getByText('Priority', { exact: true }).click();
      const label = page.locator('.gantt-phase-row span[title="No priority"]');
      await expect(label).toBeVisible();
      expect.soft(await label.evaluate(contrastRatio)).toBeGreaterThanOrEqual(4.5);
    });

    await test.step('the reporting tasks window filters by "Critical" and "No priority"', async () => {
      await owner.api.createTask(projectId, 'Ranked', { status: 'To Do', priority: 'Critical' });
      await page.goto('/worklenz/reporting/projects');
      await page.getByText('Grouped', { exact: true }).click();
      const project = page.locator('.grouped-project-item').first();
      // On the first load a group needs a second click to open.
      await expect(async () => {
        if (!(await project.isVisible())) await page.locator('.projects-grouped-view .ant-collapse-header').first().click();
        await expect(project).toBeVisible({ timeout: 1_000 });
      }).toPass({ timeout: 15_000 });
      await project.click();
      const window = page.getByRole('dialog');
      const rows = window.locator('.ant-table-tbody tr.ant-table-row');
      await expect(rows.filter({ hasText: 'Ranked' })).toBeVisible();

      for (const [option, shown, hidden] of [
        ['Critical', 'Ranked', 'Triage me'],
        ['No priority', 'Triage me', 'Ranked'],
      ]) {
        await window.locator('.ant-select').nth(1).click();
        await (await openedDropdown(page)).locator(`.ant-select-item-option[title="${option}"]`).click({ timeout: 5_000 });
        await expect(rows.filter({ hasText: hidden })).toHaveCount(0);
        await expect(rows.filter({ hasText: shown })).toBeVisible();
      }
    });

    await test.step('the list dropdown marks "No priority" as current and shows it in full', async () => {
      // Russian has one of the longest labels, English would fit even a too narrow menu.
      await owner.api.must('PUT', '/api/v1/timezones', { language: 'ru' });
      await page.goto(projectUrl(projectId));
      await page
        .locator(`[data-task-id='${taskId}'] button[aria-haspopup='listbox']`, { hasText: 'Без приоритета' })
        .click();
      const current = page.locator('button[aria-current="true"]');
      await expect.soft(current).toContainText('Current');
      const clipped = await current.getByText('Без приоритета').evaluate((el) => el.scrollWidth - el.clientWidth);
      expect.soft(clipped).toBeLessThanOrEqual(0);
    });
  });
});
