import type { Page } from '@playwright/test';
import { test, expect, newAppContext } from '../support/fixtures';
import { projectUrl } from '../support/ui';

/**
 * Smoke test for the light/dark themes at desktop and mobile sizes: the key screens must render
 * without runtime errors and without horizontal page overflow.
 *
 * Allowlist for console errors: matched against the URL the error was reported from, never against the
 * message text, and only for third-party hosts that are intentionally not reachable in CI (analytics,
 * fonts, error reporting). Same-origin / backend failures and app messages always fail.
 */
const THIRD_PARTY_ERROR_ALLOWLIST: RegExp[] = [
  /^https?:\/\/([^/]+\.)?(mixpanel\.com|sentry\.io|googletagmanager\.com|google-analytics\.com|gstatic\.com|googleapis\.com|google\.com|crisp\.chat|paddle\.com|worklenz\.com)(:\d+)?\//i,
];

const THEMES = ['light', 'dark'] as const;
const VIEWPORTS = [
  { name: 'desktop', width: 1280, height: 800 },
  { name: 'mobile', width: 375, height: 812 },
] as const;

interface PageProblems {
  pageErrors: string[];
  consoleErrors: string[];
}

function watchPage(page: Page): PageProblems {
  const problems: PageProblems = { pageErrors: [], consoleErrors: [] };
  page.on('pageerror', (error) => problems.pageErrors.push(`${page.url()} :: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() !== 'error') return;
    const location = message.location().url ?? '';
    const text = `${page.url()} :: ${message.text()} (${location})`;
    if (THIRD_PARTY_ERROR_ALLOWLIST.some((pattern) => pattern.test(location))) return;
    problems.consoleErrors.push(text);
  });
  return problems;
}

/** The app applies the theme to <html> and <body> (data-theme attribute and light/dark class). */
async function expectThemeApplied(page: Page, theme: 'light' | 'dark', label: string): Promise<void> {
  const opposite = theme === 'dark' ? 'light' : 'dark';
  for (const element of ['html', 'body']) {
    const locator = page.locator(element);
    await expect(locator, `${label}: <${element}> data-theme`).toHaveAttribute('data-theme', theme);
    await expect(locator, `${label}: <${element}> class`).toHaveClass(new RegExp(`(^|\\s)${theme}(\\s|$)`));
    await expect(locator, `${label}: <${element}> must not carry the ${opposite} class`).not.toHaveClass(new RegExp(`(^|\\s)${opposite}(\\s|$)`));
  }
}

async function expectNoHorizontalOverflow(page: Page, label: string): Promise<void> {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(metrics.scrollWidth, `${label}: horizontal overflow (scrollWidth ${metrics.scrollWidth} > clientWidth ${metrics.clientWidth})`).toBeLessThanOrEqual(
    metrics.clientWidth,
  );
}

for (const theme of THEMES) {
  for (const viewport of VIEWPORTS) {
    test(`${theme} theme @ ${viewport.name} ${viewport.width}x${viewport.height}: key screens have no errors or overflow`, async ({
      browser,
      createActor,
      openAs,
    }) => {
      const owner = await createActor('owner');
      const taskId = await owner.api.createTask(owner.seedProjectId, `Theme smoke task ${theme}`, { status: 'To Do' });
      const size = { width: viewport.width, height: viewport.height };

      // 1) Login page, logged out.
      const anonymous = await newAppContext(browser, { viewport: size, theme });
      const loginPage = await anonymous.newPage();
      const loginProblems = watchPage(loginPage);
      await loginPage.goto('/auth/login');
      await expect(loginPage.getByPlaceholder('you@company.com')).toBeVisible();
      await expectThemeApplied(loginPage, theme, `login (${viewport.name})`);
      await expectNoHorizontalOverflow(loginPage, `login (${theme}, ${viewport.name})`);
      expect(await loginPage.evaluate(() => window.localStorage.getItem('theme'))).toBe(theme);
      await anonymous.close();

      // 2) Authenticated screens.
      const page = await openAs(owner, { viewport: size });
      await page.addInitScript((value) => window.localStorage.setItem('theme', value), theme);
      const problems = watchPage(page);

      await page.goto('/worklenz/projects');
      await expect(page.getByText(/Seed owner/).first()).toBeVisible();
      await expectThemeApplied(page, theme, `projects list (${viewport.name})`);
      await expectNoHorizontalOverflow(page, `projects list (${theme}, ${viewport.name})`);

      await page.goto(projectUrl(owner.seedProjectId));
      await expect(page.getByText(owner.seedTaskName).first()).toBeVisible();
      await expectThemeApplied(page, theme, `project list view (${viewport.name})`);
      await expectNoHorizontalOverflow(page, `project list view (${theme}, ${viewport.name})`);

      await page.goto(projectUrl(owner.seedProjectId, taskId));
      await expect(page.locator('.ant-drawer-open')).toBeVisible();
      await expect(page.locator('.ant-drawer-open').getByText(`Theme smoke task ${theme}`)).toBeVisible();
      await expectThemeApplied(page, theme, `task drawer (${viewport.name})`);
      await expectNoHorizontalOverflow(page, `task drawer (${theme}, ${viewport.name})`);

      expect(loginProblems.pageErrors, 'uncaught page errors on login').toEqual([]);
      expect(loginProblems.consoleErrors, 'console.error on login').toEqual([]);
      expect(problems.pageErrors, 'uncaught page errors').toEqual([]);
      expect(problems.consoleErrors, 'console.error output').toEqual([]);
    });
  }
}
