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
