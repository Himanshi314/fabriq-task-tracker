import { test, expect } from '@playwright/test';

async function signIn(page, email, password) {
  await page.goto('/');
  await page.getByRole('radio', { name: 'fabrIQ' }).check(); await page.getByLabel('Work email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign In', exact: true }).click();
}
async function write(page, method, endpoint, body = {}) {
  const { csrfToken } = await (await page.request.get('/api/auth/me')).json();
  return page.request.fetch(`/api${endpoint}`, { method, headers: { 'X-CSRF-Token': csrfToken }, data: body });
}

test('an assignee sees only their tasks and can mark them done', async ({ page, browser }) => {
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await signIn(page, 'qa@example.com', 'QA admin password 2026!');
  await expect(page.getByRole('heading', { name: /^(Workspace Overview|Good (morning|afternoon|evening), )/ })).toBeVisible();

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

  await page.getByRole('button', { name: 'Add Task', exact: true }).click();
  const editor = page.getByRole('dialog');
  await editor.getByLabel('Task', { exact: true }).fill('Collect Meera ID card');
  await editor.getByLabel('Project', { exact: true }).fill('Assignee QA');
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
  await expect(assignee.getByRole('heading', { name: /^My Tasks/ })).toBeVisible();
  // Not leading anything: no switch to other people's tasks.
  await expect(assignee.getByRole('group', { name: 'Whose tasks' })).toHaveCount(0);
  await expect(assignee.getByText('Member', { exact: true })).toBeVisible();
  await expect(assignee.locator('.task-row')).toHaveCount(1);
  await expect(assignee.getByRole('button', { name: 'Collect Meera ID card', exact: true })).toBeVisible();
  // Anyone linked to a person can give someone a task, but HR's tools stay hidden.
  await expect(assignee.getByRole('button', { name: 'Add Task', exact: true })).toBeVisible();
  for (const name of ['Excel CSV', 'Download report', 'Manage access', 'Departments & people']) {
    await expect(assignee.getByRole('button', { name, exact: true })).toHaveCount(0);
  }
  await expect(assignee.getByLabel('Filter by assignee')).toHaveCount(0);
  await expect(assignee.getByRole('button', { name: /^Delete / })).toHaveCount(0);
  expect(await assignee.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false);
  await assignee.screenshot({ path: 'test-results/assignee-mobile.png', fullPage: true });

  // HR's task waits for Meera: she accepts it with the date she'll finish by before she can update it.
  const requests = assignee.getByRole('region', { name: 'Requests' });
  await expect(requests.getByText('Requests for you')).toBeVisible();
  await expect(assignee.getByRole('button', { name: 'Update Collect Meera ID card', exact: true })).toHaveCount(0);
  await requests.getByRole('button', { name: 'Accept' }).click();
  await requests.getByLabel('I’ll finish by').fill('2026-12-31');
  await requests.getByLabel('Time (optional)').fill('15:30');
  await requests.getByRole('button', { name: 'Accept' }).click();
  await expect(assignee.getByRole('status')).toContainText('You’ve committed to 31 Dec 2026, 15:30');
  await expect(requests).toHaveCount(0);
  // Once accepted, it's suggested for My day; picking it puts it on today's list.
  const myDay = assignee.getByRole('region', { name: 'My day' });
  await myDay.getByRole('button', { name: 'Add Collect Meera ID card to today' }).click();
  await expect(myDay.getByRole('button', { name: 'Open Collect Meera ID card' })).toBeVisible();
  await expect(myDay).toContainText('0 of 1 done');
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
  await assigneeFolders.getByRole('button', { name: /^Completed/ }).click();
  await expect(assignee.getByLabel('Status for Collect Meera ID card')).toHaveValue('Done');
  expect(await assignee.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false);

  await page.getByRole('button', { name: 'Refresh tasks' }).click();
  await page.getByRole('group', { name: 'Task folders' }).getByRole('button', { name: /^Completed/ }).click();
  await expect(page.getByLabel('Status for Collect Meera ID card')).toHaveValue('Done');
  // HR sees that Meera picked it for today.
  await expect(page.locator('.task-row', { has: page.getByRole('button', { name: 'Collect Meera ID card', exact: true }) }).locator('.today-badge')).toBeVisible();
  await page.getByRole('button', { name: 'Edit Collect Meera ID card', exact: true }).click();
  await expect(page.getByRole('dialog').getByLabel('Notes / next step')).toHaveValue('Collected and handed over.');
  await page.getByRole('button', { name: 'Close dialog' }).click();

  // Leading a project adds "Projects I lead": the team's tasks, separate from her own list and progress.
  const qa = (await (await assignee.request.get('/api/tracker')).json()).projects.find((item) => item.name === 'Assignee QA');
  expect((await write(assignee, 'POST', `/projects/${qa.id}/lead`)).status()).toBe(200);
  await assignee.reload();
  const lens = assignee.getByRole('group', { name: 'Whose tasks' });
  await expect(lens.getByRole('button', { name: 'My tasks' })).toHaveAttribute('aria-pressed', 'true');
  await lens.getByRole('button', { name: 'Projects I Own' }).click();
  await expect(assignee.getByRole('heading', { name: /^Projects I Own/ })).toBeVisible();
  await expect(assignee.getByRole('region', { name: 'My day' })).toHaveCount(0);
  await lens.getByRole('button', { name: 'My tasks' }).click();
  const meeraOwner = (await (await assignee.request.get('/api/auth/me')).json()).user.ownerId;
  expect((await write(assignee, 'DELETE', `/projects/${qa.id}/leads/${meeraOwner}`)).status()).toBe(200);

  // Leave the shared browser-test workspace as it was.
  const tracker = await (await page.request.get('/api/tracker')).json();
  const task = tracker.tasks.find((item) => item.title === 'Collect Meera ID card');
  expect((await write(page, 'DELETE', `/tasks/${task.id}`, { version: task.version })).status()).toBe(204);
  const user = (await (await page.request.get('/api/users')).json()).users.find((item) => item.email === 'meera@example.com');
  expect((await write(page, 'PATCH', `/users/${user.id}`, { role: 'viewer', active: false, ownerId: '' })).status()).toBe(200);
  expect((await write(page, 'DELETE', `/owners/${task.ownerId}`)).status()).toBe(204);
  await context.close();
  expect(pageErrors).toEqual([]);
});
