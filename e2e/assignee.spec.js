import { test, expect } from '@playwright/test';

async function signIn(page, email, password) {
  await page.goto('/');
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
}
async function write(page, method, endpoint, body = {}) {
  const { csrfToken } = await (await page.request.get('/api/auth/me')).json();
  return page.request.fetch(`/api${endpoint}`, { method, headers: { 'X-CSRF-Token': csrfToken }, data: body });
}

test('an assignee sees only their tasks and can mark them done', async ({ page, browser }) => {
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await signIn(page, 'qa@example.com', 'QA admin password 2026!');
  await expect(page.getByRole('heading', { name: 'Let’s get set up.' })).toBeVisible();

  await page.getByRole('button', { name: 'Manage access' }).click();
  const settings = page.getByRole('dialog');
  await settings.getByRole('button', { name: 'Add person' }).click();
  await settings.getByLabel('Name', { exact: true }).fill('Meera Assignee');
  await settings.getByLabel('Email', { exact: true }).fill('meera@example.com');
  await settings.getByLabel('Access', { exact: true }).selectOption('assignee');
  await expect(settings.getByLabel('Tasks assigned to', { exact: true })).toHaveValue('');
  await settings.getByLabel('Temporary password', { exact: true }).fill('Temporary assignee password 2026!');
  await settings.getByRole('button', { name: 'Create account' }).click();
  await expect(settings.getByText('Temporary login', { exact: true })).toBeVisible();
  const row = settings.locator('.user-row').filter({ hasText: 'meera@example.com' });
  await expect(row.getByLabel('Access for Meera Assignee')).toHaveValue('assignee');
  await expect(row.getByLabel('Tasks assigned to for Meera Assignee')).toHaveValue(/.+/);
  await settings.getByRole('button', { name: 'Close dialog' }).click();

  await page.getByRole('button', { name: 'Add task', exact: true }).click();
  const editor = page.getByRole('dialog');
  await editor.getByLabel('Task', { exact: true }).fill('Collect Meera ID card');
  await editor.getByLabel('Workstream', { exact: true }).fill('Assignee QA');
  await editor.getByLabel('Assigned to', { exact: true }).selectOption({ label: 'Meera Assignee' });
  await editor.getByLabel('Notes / next step').fill('Pick up from reception');
  await editor.getByRole('button', { name: 'Save task' }).click();
  await expect(editor).toHaveCount(0);

  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const assignee = await context.newPage();
  assignee.on('pageerror', (error) => pageErrors.push(error.message));
  await signIn(assignee, 'meera@example.com', 'Temporary assignee password 2026!');
  await assignee.getByLabel('Temporary password').fill('Temporary assignee password 2026!');
  await assignee.getByLabel('New password', { exact: true }).fill('Permanent assignee password 2026!');
  await assignee.getByLabel('Confirm new password').fill('Permanent assignee password 2026!');
  await assignee.getByRole('button', { name: 'Save password' }).click();
  await expect(assignee.getByRole('heading', { name: /Your assigned tasks/ })).toBeVisible();
  await expect(assignee.getByText('Assignee', { exact: true })).toBeVisible();
  await expect(assignee.locator('.task-row')).toHaveCount(1);
  await expect(assignee.getByRole('button', { name: 'Collect Meera ID card', exact: true })).toBeVisible();
  for (const name of ['Add task', 'Excel CSV', 'Download report', 'Manage access', 'Departments & people']) {
    await expect(assignee.getByRole('button', { name, exact: true })).toHaveCount(0);
  }
  await expect(assignee.getByLabel('Filter by assignee')).toHaveCount(0);
  await expect(assignee.getByRole('button', { name: /^Delete / })).toHaveCount(0);
  expect(await assignee.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false);
  await assignee.screenshot({ path: 'test-results/assignee-mobile.png', fullPage: true });

  await assignee.getByRole('button', { name: 'Update Collect Meera ID card', exact: true }).click();
  const update = assignee.getByRole('dialog');
  await expect(update.getByLabel('Task', { exact: true })).toHaveCount(0);
  await expect(update.getByLabel('Assigned to', { exact: true })).toHaveCount(0);
  await update.getByLabel('Status', { exact: true }).selectOption('Done');
  await update.getByLabel('Notes / next step').fill('Collected and handed over.');
  await assignee.screenshot({ path: 'test-results/assignee-update.png' });
  await update.getByRole('button', { name: 'Save update' }).click();
  await expect(update).toHaveCount(0);
  await expect(assignee.getByRole('status')).toContainText('Task moved to Done.');
  await expect(assignee.getByLabel('Status for Collect Meera ID card')).toHaveCount(0);
  const assigneeFolders = assignee.getByRole('group', { name: 'Task folders' });
  await expect(assigneeFolders.getByRole('button', { name: /^Archived/ })).toHaveCount(0);
  await assigneeFolders.getByRole('button', { name: /^Done/ }).click();
  await expect(assignee.getByLabel('Status for Collect Meera ID card')).toHaveValue('Done');
  expect(await assignee.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false);

  await page.getByRole('button', { name: 'Refresh tasks' }).click();
  await page.getByRole('group', { name: 'Task folders' }).getByRole('button', { name: /^Done/ }).click();
  await expect(page.getByLabel('Status for Collect Meera ID card')).toHaveValue('Done');
  await page.getByRole('button', { name: 'Edit Collect Meera ID card', exact: true }).click();
  await expect(page.getByRole('dialog').getByLabel('Notes / next step')).toHaveValue('Collected and handed over.');
  await page.getByRole('button', { name: 'Close dialog' }).click();

  // Leave the shared browser-test workspace as it was.
  const tracker = await (await page.request.get('/api/tracker')).json();
  const task = tracker.tasks.find((item) => item.title === 'Collect Meera ID card');
  expect((await write(page, 'DELETE', `/tasks/${task.id}`, { version: task.version })).status()).toBe(204);
  const user = (await (await page.request.get('/api/users')).json()).users.find((item) => item.email === 'meera@example.com');
  expect((await write(page, 'PATCH', `/users/${user.id}`, { role: 'viewer', active: false })).status()).toBe(200);
  expect((await write(page, 'DELETE', `/owners/${task.ownerId}`)).status()).toBe(204);
  await context.close();
  expect(pageErrors).toEqual([]);
});
