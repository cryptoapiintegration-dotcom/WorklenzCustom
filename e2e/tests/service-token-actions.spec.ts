import { test, expect } from '../support/fixtures';

/**
 * Settings -> Webhooks -> Service API Tokens: the token table is wider than its container at a laptop
 * width, so Rotate and Revoke must stay on screen without scrolling the table.
 */
test('service token actions stay on screen at 1440px', async ({ workspace, openAs }) => {
  const { owner, member } = workspace;
  // A name long enough that the table overflows its container.
  const name = 'Connector token of the developer agent used by the nightly delivery pipeline';
  await owner.api.must('POST', '/api/v1/webhooks/tokens', { name, user_id: member.userId });

  const page = await openAs(owner, { viewport: { width: 1440, height: 900 } });
  await page.goto('/worklenz/settings/webhooks');
  await page.getByRole('tab', { name: /Service API Tokens/ }).click();

  const table = page.getByRole('tabpanel').locator('.ant-table-content');
  await expect(table.getByText(name)).toBeVisible();
  expect(await table.evaluate((el) => el.scrollWidth - el.clientWidth), 'the table must overflow').toBeGreaterThan(0);

  for (const action of [/Rotate$/, /Revoke$/]) {
    await expect(page.getByRole('button', { name: action })).toBeInViewport({ ratio: 1 });
  }
});
