import { expect } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import type { Actor } from './fixtures';

/** Logs in through the real two-step login form (email -> Next -> password -> Log in). */
export async function loginViaUi(page: Page, user: Pick<Actor, 'email' | 'password'>): Promise<void> {
  await page.goto('/auth/login');
  await page.getByPlaceholder('you@company.com').fill(user.email);
  await page.getByRole('button', { name: 'Next' }).click();
  await page.getByPlaceholder('Enter your password').fill(user.password);
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page).toHaveURL(/\/worklenz\//);
}

/** Opens the user menu in the navbar and clicks "Log Out". */
export async function logoutViaUi(page: Page): Promise<void> {
  await page.locator('header .ant-avatar, .ant-layout-header .ant-avatar').last().click();
  await page.getByText('Log Out', { exact: true }).click();
  await expect(page).toHaveURL(/\/auth\/login/);
}

export function projectUrl(projectId: string, taskId?: string): string {
  const task = taskId ? `&task=${taskId}` : '';
  return `/worklenz/projects/${projectId}?tab=tasks-list&pinned_tab=tasks-list${task}`;
}

/** Locators for the task drawer (right-hand panel). */
export function drawerOf(page: Page) {
  return page.locator('.ant-drawer-open');
}

/**
 * The open antd Select dropdown, once it has finished scaling in. A click made earlier can land on
 * another option, or on none, when the list grows under the pointer.
 */
export async function openedDropdown(page: Page): Promise<Locator> {
  // Counts closing dropdowns too, so a strict locator never meets two of them.
  await expect(page.locator('.ant-select-dropdown[class*="ant-slide-"]')).toHaveCount(0);
  return page.locator('.ant-select-dropdown:visible');
}

/** Opens the status select in the drawer header and picks `status`. */
export async function setDrawerStatus(page: Page, status: string): Promise<void> {
  const drawer = drawerOf(page);
  await drawer.locator('.task-drawer-status-select').click();
  await (await openedDropdown(page)).locator(`.ant-select-item-option[title="${status}"]`).click();
}

/** The Details toggle of the drawer: Details is its own section and is collapsed on every task open. */
export function detailsToggleOf(page: Page) {
  return drawerOf(page).getByRole('button', { name: 'Details', exact: true });
}

/** Expands the Details section when it is collapsed (its field labels and pickers are hidden otherwise). */
export async function expandDetails(page: Page): Promise<void> {
  const toggle = detailsToggleOf(page);
  await expect(toggle).toBeVisible();
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
}

export async function setDrawerPriority(page: Page, priority: string): Promise<void> {
  await expandDetails(page);
  const drawer = drawerOf(page);
  await drawer.getByText('Priority', { exact: true }).locator('xpath=following::div[contains(@class,"ant-select")][1]').click();
  await (await openedDropdown(page)).getByText(priority, { exact: true }).click();
}

/** Renames the task through the drawer title (heading -> input -> Enter). */
export async function renameInDrawer(page: Page, from: string, to: string): Promise<void> {
  const drawer = drawerOf(page);
  await drawer.getByRole('heading', { name: from }).click();
  const input = drawer.locator('.task-drawer-title-name input');
  await input.fill(to);
  await input.press('Enter');
  await expect(drawer.getByRole('heading', { name: to })).toBeVisible();
}

/** Writes the description with the rich-text editor and saves it. */
export async function setDescriptionInDrawer(page: Page, text: string): Promise<void> {
  const drawer = drawerOf(page);
  await drawer.getByText('Click to add description').click();
  const editor = drawer.locator('.ProseMirror[contenteditable="true"]').first();
  await editor.click();
  await page.keyboard.type(text);
  await drawer.getByRole('button', { name: 'Save', exact: true }).click();
}

export async function assignInDrawer(page: Page, memberName: string): Promise<void> {
  await expandDetails(page);
  const drawer = drawerOf(page);
  await drawer.getByText('Assignees', { exact: true }).locator('xpath=following::button[1]').click();
  const popup = page.locator('.ant-popover:visible, .ant-dropdown:visible');
  await expect(popup).toBeVisible();
  // The popup moves while it scales in, and a click made then can land on the search box instead of the row.
  await expect(page.locator('.ant-dropdown[class*="ant-slide-"]')).toHaveCount(0);
  await popup.getByText(memberName, { exact: true }).click();
  // The change is sent over the socket as soon as the row is toggled (callers read it back through the API).
  await page.keyboard.press('Escape');
  await expect(visibleSearchBox(page)).toHaveCount(0);
}

/** Creates (or picks) a label from the drawer's label popup by typing the name and pressing Enter. */
export async function addLabelInDrawer(page: Page, label: string): Promise<void> {
  await expandDetails(page);
  const drawer = drawerOf(page);
  await drawer.getByText('Labels', { exact: true }).locator('xpath=following::button[1]').click();
  const search = visibleSearchBox(page);
  await search.fill(label);
  await search.press('Enter');
  await expect(drawer.getByText(label)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(search).toHaveCount(0);
}

/** The assignee and label popups stay in the DOM (hidden) after closing; only count the open one. */
function visibleSearchBox(page: Page) {
  return page.locator('input[placeholder="Search or create"]:visible');
}

export type Theme = 'light' | 'dark';

/** Stores the theme the way the app does and reloads into it. */
export async function reloadInTheme(page: Page, theme: Theme): Promise<void> {
  await page.evaluate(value => window.localStorage.setItem('theme', value), theme);
  await page.reload();
  await expect(page.locator('html')).toHaveClass(new RegExp(`(^|\\s)${theme}(\\s|$)`));
}

export async function expectNoHorizontalOverflow(page: Page, label: string): Promise<void> {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(metrics.scrollWidth, `${label}: horizontal overflow (scrollWidth ${metrics.scrollWidth} > clientWidth ${metrics.clientWidth})`).toBeLessThanOrEqual(
    metrics.clientWidth,
  );
}

/** Every target lies inside the task drawer, and nothing around it overflows sideways. */
export async function expectFitsDrawer(page: Page, targets: Locator[], label: string): Promise<void> {
  const panel = drawerOf(page).locator('.ant-drawer-content-wrapper');
  // Retried as a whole: the drawer slides in and its content re-lays out after a viewport change.
  await expect(async () => {
    const drawer = (await panel.boundingBox())!;
    expect(drawer.x, `${label}: drawer left edge`).toBeGreaterThanOrEqual(-0.5);
    expect(drawer.x + drawer.width, `${label}: drawer right edge`).toBeLessThanOrEqual(page.viewportSize()!.width + 0.5);
    for (const target of targets) {
      const box = (await target.boundingBox())!;
      expect(box.x, `${label}: ${target} left edge`).toBeGreaterThanOrEqual(drawer.x - 0.5);
      expect(box.x + box.width, `${label}: ${target} right edge`).toBeLessThanOrEqual(drawer.x + drawer.width + 0.5);
      const overflowing = await target.evaluate(element => {
        const found: string[] = [];
        for (let node: Element | null = element; node && !node.matches('.ant-drawer-content-wrapper'); node = node.parentElement) {
          if (getComputedStyle(node).overflowX !== 'visible' && node.scrollWidth > node.clientWidth) {
            found.push(`${node.className}: ${node.scrollWidth} > ${node.clientWidth}`);
          }
        }
        return found;
      });
      expect(overflowing, `${label}: overflow around ${target}`).toEqual([]);
    }
    await expectNoHorizontalOverflow(page, label);
  }).toPass({ timeout: 20_000 });
}

/**
 * WCAG contrast of every matched element that has text of its own, against the backgrounds painted
 * behind it. A canvas does the compositing, so translucent text and backgrounds count as they look.
 */
export function textContrasts(targets: Locator): Promise<Array<{ text: string; ratio: number }>> {
  return targets.evaluateAll(elements => {
    const context = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
    const paint = (color: string) => {
      context.fillStyle = color;
      context.fillRect(0, 0, 1, 1);
    };
    const luminance = () => {
      const [r, g, b] = Array.from(context.getImageData(0, 0, 1, 1).data, value => {
        const part = value / 255;
        return part <= 0.03928 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    return elements.flatMap(element => {
      const text = Array.from(element.childNodes)
        .filter(node => node.nodeType === Node.TEXT_NODE)
        .map(node => node.textContent)
        .join('')
        .trim();
      if (!text || !element.checkVisibility({ visibilityProperty: true, opacityProperty: true })) return [];
      const backgrounds: string[] = [];
      for (let node: Element | null = element; node; node = node.parentElement) {
        backgrounds.unshift(getComputedStyle(node).backgroundColor);
      }
      paint('#fff');
      backgrounds.forEach(paint);
      const behind = luminance();
      paint(getComputedStyle(element).color);
      const front = luminance();
      return [{ text, ratio: (Math.max(front, behind) + 0.05) / (Math.min(front, behind) + 0.05) }];
    });
  });
}

/** Contrast of the text of one element; 0 while there is none. */
export async function contrast(target: Locator): Promise<number> {
  return (await textContrasts(target))[0]?.ratio ?? 0;
}

/**
 * Fails unless Chromium draws the emoji of every matched element with a color emoji font: without one they
 * come out as squares or monochrome glyphs, which a text assertion does not see. Each element has to hold
 * the emoji as its own text, as the protocol reports the fonts of a node's own text only.
 */
export async function expectColorEmojiFont(elements: Locator): Promise<void> {
  await expect(elements.first()).toBeVisible();
  const texts = await elements.evaluateAll((nodes) =>
    nodes.map((node) => {
      node.setAttribute('data-font-probe', '');
      return node.textContent;
    }),
  );
  // Not detached, the page closes it: detaching resets the emulated pointer, and `(hover: hover)` stops matching
  // for the rest of the test.
  const cdp = await elements.page().context().newCDPSession(elements.page());
  await cdp.send('DOM.enable');
  await cdp.send('CSS.enable');
  const { root } = await cdp.send('DOM.getDocument');
  const { nodeIds } = await cdp.send('DOM.querySelectorAll', { nodeId: root.nodeId, selector: '[data-font-probe]' });
  const drawn: string[] = [];
  for (const [index, nodeId] of nodeIds.entries()) {
    const { fonts } = await cdp.send('CSS.getPlatformFontsForNode', { nodeId });
    const families = fonts.map((font) => font.familyName);
    if (!families.length || !families.every((family) => /Color Emoji/.test(family))) {
      drawn.push(`${texts[index]} in ${families.join(', ') || 'no font'}`);
    }
  }
  await elements.evaluateAll((nodes) => nodes.forEach((node) => node.removeAttribute('data-font-probe')));
  expect(nodeIds).toHaveLength(texts.length);
  expect(drawn, 'No color emoji font: install the fonts-noto-color-emoji package (see e2e/README.md)').toEqual([]);
}

/** Opens the thread view of a root comment through its pill. */
export async function openThread(page: Page, rootId: string): Promise<Locator> {
  const drawer = drawerOf(page);
  await drawer.locator(`.comment-thread[data-thread-id="${rootId}"] .wl-thread-pill`).click();
  const view = drawer.getByTestId('comment-thread-view');
  await expect(view).toHaveAttribute('data-thread-id', rootId);
  return view;
}

/** Leaves the thread view through its Back button. */
export async function leaveThread(page: Page): Promise<void> {
  const drawer = drawerOf(page);
  await drawer.getByRole('button', { name: 'Back to comments' }).click();
  await expect(drawer.getByTestId('comment-thread-view')).toHaveCount(0);
}
