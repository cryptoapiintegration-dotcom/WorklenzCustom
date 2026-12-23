import { expect } from '@playwright/test';
import type { Page } from '@playwright/test';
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
