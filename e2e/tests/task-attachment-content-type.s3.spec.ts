import { test, expect } from '../support/fixtures';
import { drawerOf, projectUrl } from '../support/ui';

/**
 * The browser puts an attachment straight into object storage, which serves whatever type the object
 * has. That type must follow the checked file name and bytes, not what the browser declares.
 */

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADElEQVR4nGP4//8/AAX+Av4N70a4AAAAAElFTkSuQmCC',
  'base64',
);
const PAGE = Buffer.from('<!doctype html><script>document.title = "script ran"</script>');
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script><rect/></svg>');

const FILES = [
  { name: 'photo.png', mimeType: 'text/html', buffer: PNG, served: 'image/png' },
  { name: 'fake.png', mimeType: 'image/png', buffer: PAGE, served: 'binary/octet-stream' },
  { name: 'page.html', mimeType: 'text/html', buffer: PAGE, served: 'binary/octet-stream' },
  { name: 'drawing.svg', mimeType: 'image/svg+xml', buffer: SVG, served: 'image/svg+xml' },
];

test('task attachments are served with the type of their checked name and bytes', async ({ createActor, openAs }) => {
  const owner = await createActor('owner');
  const taskId = await owner.api.createTask(owner.seedProjectId, 'Attachments');
  const page = await openAs(owner);

  const confirmed: boolean[] = [];
  page.on('response', async (response) => {
    if (response.url().endsWith('/api/v1/attachments/tasks/confirm')) confirmed.push((await response.json()).done);
  });

  await page.goto(projectUrl(owner.seedProjectId, taskId));
  await drawerOf(page)
    .locator('.task-drawer-attachments-upload input[type="file"]')
    .setInputFiles(FILES.map(({ name, mimeType, buffer }) => ({ name, mimeType, buffer })));
  await expect.poll(() => confirmed).toEqual(FILES.map(() => true));

  const attachments = await owner.api.must<Array<{ name: string; url: string }>>(
    'GET',
    `/api/v1/attachments/tasks/${taskId}`,
  );
  const urlOf = (name: string) => attachments.find((attachment) => attachment.name === name)!.url;

  for (const file of FILES) {
    // Without cookies or credentials, as anyone holding the link reads it.
    const response = await fetch(urlOf(file.name));
    expect(response.status, file.name).toBe(200);
    expect(response.headers.get('content-type'), file.name).toBe(file.served);
    const body = Buffer.from(await response.arrayBuffer());
    if (file.name === 'drawing.svg') expect(body.toString()).not.toContain('script');
    else expect(body.equals(file.buffer), file.name).toBe(true);
  }

  // Opening the HTML attachment saves it instead of running it on the storage origin.
  const download = page.waitForEvent('download');
  await page.goto(urlOf('page.html')).catch(() => undefined);
  await download;
  await expect(page).not.toHaveTitle('script ran');
});
