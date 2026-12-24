import type { Page } from '@playwright/test';
import { test, expect } from '../support/fixtures';
import type { Actor } from '../support/fixtures';
import { setOrganizationLicense } from '../support/db';
import type { LicenseKey } from '../support/db';
import { drawerOf, expandDetails, projectUrl } from '../support/ui';

/**
 * The stack runs with WORKLENZ_DEPLOYMENT_MODE=self_hosted (see playwright.config.ts). A self-hosted
 * organization can still carry a legacy TRIAL (9999 days) or FREE license key; the UI must not show any
 * SaaS trial, upgrade or paywall surface for it, and the Billing page must be unreachable.
 */
const CROWN = '.anticon-crown';
const TRIAL_BADGE = '.trial-badge';

async function ownerOnLicense(createActor: (label: string) => Promise<Actor>, license: LicenseKey): Promise<Actor> {
  const owner = await createActor('owner');
  await setOrganizationLicense(owner.email, license);
  // The deployment/licence hints come from the session payload the UI reads.
  const session = await owner.api.session();
  expect(session.user.deployment_mode, 'backend must run in self_hosted mode').toBe('self_hosted');
  expect(session.user.subscription_type, 'organization license must be the one under test').toBe(license);
  return owner;
}

async function expectNoSaasChrome(page: Page, label: string): Promise<void> {
  const header = page.locator('.ant-layout-header, header').first();
  await expect(header, `${label}: header`).toBeVisible();
  await expect(page.locator(TRIAL_BADGE), `${label}: trial badge`).toHaveCount(0);
  await expect(page.getByText(/\d+\s*d left|Last day!/), `${label}: trial countdown text`).toHaveCount(0);
  await expect(page.getByRole('button', { name: /upgrade/i }), `${label}: upgrade button`).toHaveCount(0);
  await expect(page.locator('.ant-modal-wrap:visible', { hasText: /upgrade|pricing|plan/i }), `${label}: upgrade modal`).toHaveCount(0);
  await expect(header.locator(CROWN), `${label}: crown icons in header`).toHaveCount(0);
}

const LICENSES: LicenseKey[] = ['TRIAL', 'FREE', 'SELF_HOSTED'];

for (const license of LICENSES) {
  test(`self-hosted ${license} license: no trial, upgrade or crown UI in header and task drawer`, async ({ createActor, openAs }) => {
    const owner = await ownerOnLicense(createActor, license);
    const taskName = `No paywall task ${license}`;
    const taskId = await owner.api.createTask(owner.seedProjectId, taskName, { status: 'To Do' });
    const page = await openAs(owner);

    await page.goto('/worklenz/home');
    await expect(page.getByText(/Seed owner|E2E Owner/).first()).toBeVisible();
    await expectNoSaasChrome(page, `home (${license})`);

    await page.goto(projectUrl(owner.seedProjectId));
    await expect(page.getByText(owner.seedTaskName).first()).toBeVisible();
    await expectNoSaasChrome(page, `project (${license})`);

    await page.goto(projectUrl(owner.seedProjectId, taskId));
    const drawer = drawerOf(page);
    await expect(drawer).toBeVisible();
    await expect(drawer.getByText(taskName)).toBeVisible();

    // Time Log / Activity Log tabs are unlocked: no crown and not disabled.
    for (const tabName of ['Time Log', 'Activity Log']) {
      const tab = drawer.getByRole('tab', { name: tabName });
      await expect(tab, `${tabName} tab`).toBeVisible();
      await expect(tab, `${tabName} tab must be enabled`).not.toHaveAttribute('aria-disabled', 'true');
      await expect(tab.locator(CROWN), `${tabName} tab crown`).toHaveCount(0);
    }

    // Billable, Recurring, Custom Fields and Notify live in the Details section.
    await expandDetails(page);
    await expect(drawer.getByText('Billable', { exact: true }).first()).toBeVisible();
    await expect(drawer.locator(CROWN), 'crown icons anywhere in the task drawer').toHaveCount(0);

    // Switching to the premium-looking tabs must not raise an upgrade prompt.
    await drawer.getByRole('tab', { name: 'Time Log' }).click();
    await drawer.getByRole('tab', { name: 'Activity Log' }).click();
    await expect(page.locator('.ant-modal-wrap:visible')).toHaveCount(0);
  });

  test(`self-hosted ${license} license: Admin Center has no Billing item and the billing URL redirects`, async ({ createActor, openAs }) => {
    const owner = await ownerOnLicense(createActor, license);
    const page = await openAs(owner);

    await page.goto('/worklenz/admin-center/overview');
    const sidebarMenu = page.locator('.wl-sidebar-menu');
    await expect(sidebarMenu.getByRole('menuitem', { name: 'Overview' })).toBeVisible();
    await expect(sidebarMenu.getByRole('menuitem', { name: 'Billing' })).toHaveCount(0);
    await expectNoSaasChrome(page, `admin center (${license})`);

    await page.goto('/worklenz/admin-center/billing');
    await expect(page).toHaveURL(/\/worklenz\/admin-center\/overview$/);
    await expect(page.getByText(/current plan|upgrade|pricing/i)).toHaveCount(0);
  });
}
