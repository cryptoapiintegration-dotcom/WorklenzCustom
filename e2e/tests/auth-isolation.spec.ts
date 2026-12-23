import { test, expect } from '../support/fixtures';
import { ApiClient } from '../support/api';
import { API_URL } from '../support/env';
import { loginViaUi, logoutViaUi, projectUrl } from '../support/ui';

test('login persists across reload, other teams cannot read the project or task, logout ends the session', async ({
  createActor,
  openAs,
  page,
}) => {
  const alice = await createActor('alice');
  const bob = await createActor('bob');
  const browserApi = new ApiClient(page.context().request, API_URL);
  const secretTaskName = `Confidential task ${Date.now()}`;
  const aliceTaskId = await alice.api.createTask(alice.seedProjectId, secretTaskName, { status: 'To Do' });

  await test.step('user A logs in through the UI and keeps the session after a reload', async () => {
    await loginViaUi(page, alice);
    await expect(page).toHaveURL(/\/worklenz\/home/);
    await page.reload();
    await expect(page).toHaveURL(/\/worklenz\//);
    await expect(page).not.toHaveURL(/\/auth\/login/);
    await expect(page.getByRole('link', { name: 'Projects' })).toBeVisible();

    // The UI login created its own server session; read it back through the browser's cookies.
    const session = await browserApi.session();
    expect(session.authenticated).toBe(true);
    expect(session.user.email).toBe(alice.email);
  });

  await test.step('user B (another team) is denied by the API for the project and the task', async () => {
    const urls = [
      `/api/v1/projects/${alice.seedProjectId}`,
      `/api/v1/tasks/list/v3/${alice.seedProjectId}?group=status`,
      `/api/v1/tasks/info?task_id=${aliceTaskId}&project_id=${alice.seedProjectId}`,
      `/api/v1/task-comments/${aliceTaskId}`,
    ];
    for (const url of urls) {
      const denied = await bob.api.get(url);
      expect([403, 404], `${url} should be denied for another team`).toContain(denied.status);
      expect(denied.envelope?.done).toBe(false);
      expect(denied.body).toBeNull();
      expect(JSON.stringify(denied.envelope)).not.toContain(secretTaskName);

      // The owner still gets the data, so the denial is about access and not a broken URL.
      const allowed = await alice.api.get(url);
      expect(allowed.status, `${url} should work for the owner`).toBe(200);
    }
  });

  await test.step('user B opening the project and task URL in the browser sees none of the data', async () => {
    const bobPage = await openAs(bob);
    await bobPage.goto(projectUrl(alice.seedProjectId, aliceTaskId));
    // The app bounces the user to their own project list and explains why.
    await expect(bobPage).toHaveURL(/\/worklenz\/projects\/all-projects/);
    await expect(bobPage.getByText(/do not have permission/i).first()).toBeVisible();
    await expect(bobPage.getByText(secretTaskName)).toHaveCount(0);
    await expect(bobPage.getByText(alice.name)).toHaveCount(0);
    await expect(bobPage.locator('.ant-drawer-open')).toHaveCount(0);
    expect(await bobPage.content()).not.toContain(secretTaskName);
  });

  await test.step('logout through the UI invalidates the session', async () => {
    await logoutViaUi(page);
    expect((await browserApi.session()).authenticated).toBe(false);
    const afterLogout = await browserApi.get('/api/v1/projects?index=1&size=10');
    expect(afterLogout.status).toBe(401);

    // Protected pages send the logged-out browser back to the login form.
    await page.goto('/worklenz/projects');
    await expect(page).toHaveURL(/\/auth\/login/);
  });
});
