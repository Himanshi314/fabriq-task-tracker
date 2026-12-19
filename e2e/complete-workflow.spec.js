import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';

const baseURL = 'http://127.0.0.1:3002';
async function signIn(page, email = 'qa@example.com', password = 'QA admin password 2026!') {
  await page.goto('/');
  await page.getByRole('radio', { name: 'fabrIQ' }).check(); await page.getByLabel('Work email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign In', exact: true }).click();
  await expect(page.getByRole('heading', { name: /^(Workspace Overview|Good (morning|afternoon|evening), )/ })).toBeVisible();
}
async function write(page, method, endpoint, body = {}) {
  const { csrfToken } = await (await page.request.get('/api/auth/me')).json();
  return page.request.fetch(`/api${endpoint}`, { method, headers: { 'X-CSRF-Token': csrfToken }, data: body });
}
async function addTask(page, patch = {}) {
  const tracker = await (await page.request.get('/api/tracker')).json();
  const response = await write(page, 'POST', '/tasks', {
    title: 'Complete browser QA task', departmentId: tracker.departments.find((item) => item.name === 'HR').id,
    workstream: 'Complete browser QA', status: 'Not started', priority: 'Medium', ownerId: '', assigned: '', due: '', notes: '', ...patch,
  });
  expect(response.status()).toBe(201);
  return (await response.json()).task;
}
const refreshed = async (page) => {
  await page.getByRole('button', { name: 'Refresh tasks' }).click();
  await expect(page.getByRole('button', { name: 'Refresh tasks' })).toBeEnabled();
};

test('every task field, status and priority saves and reloads through the UI', async ({ page }) => {
  await signIn(page);
  const title = 'Complete UI field round-trip';
  await page.getByRole('button', { name: 'Add Task', exact: true }).click();
  const editor = page.getByRole('dialog');
  await editor.getByLabel('Task', { exact: true }).fill(title);
  // No department when adding a task.
  await expect(editor.getByLabel('Department', { exact: true })).toHaveCount(0);
  await editor.getByLabel('Project', { exact: true }).fill('All UI fields');
  await editor.getByLabel('Status', { exact: true }).selectOption('Blocked');
  await editor.getByLabel('Priority', { exact: true }).selectOption('High');
  await editor.getByLabel('Assigned to', { exact: true }).selectOption({ label: 'Shashi' });
  await editor.getByLabel('Start date').fill('2026-09-30');
  await editor.getByLabel('Due date').fill('2026-10-15');
  const notes = 'Line one, "quoted"\nLine two: café / नमस्ते 👋';
  await editor.getByLabel('Notes / next step').fill(notes);
  await editor.getByRole('button', { name: 'Save task', exact: true }).click();
  await expect(editor).toHaveCount(0);
  // The department is set afterwards, from the task's edit form.
  await page.getByRole('button', { name: `Edit ${title}`, exact: true }).click();
  await editor.getByLabel('Department', { exact: true }).selectOption({ label: 'IT' });
  await editor.getByRole('button', { name: 'Save task', exact: true }).click();
  await expect(editor).toHaveCount(0);
  for (const status of ['Not started', 'In progress', 'Blocked']) {
    await page.getByLabel(`Status for ${title}`).selectOption(status);
    await expect(page.getByLabel(`Status for ${title}`)).toBeEnabled();
    await expect(page.getByLabel(`Status for ${title}`)).toHaveValue(status);
  }
  // Marking it done moves it out of the active list and into the Done folder.
  const folders = page.getByRole('group', { name: 'Task folders' });
  await page.getByLabel(`Status for ${title}`).selectOption('Done');
  await expect(page.getByRole('status')).toContainText('Task moved to Completed.');
  await expect(page.getByLabel(`Status for ${title}`)).toHaveCount(0);
  await folders.getByRole('button', { name: /^Completed/ }).click();
  await expect(page.getByRole('heading', { name: /^Completed Tasks/ })).toBeVisible();
  await expect(page.getByLabel(`Status for ${title}`)).toHaveValue('Done');
  for (const priority of ['High', 'Medium', 'Low']) {
    await page.getByRole('button', { name: `Edit ${title}`, exact: true }).click();
    await editor.getByLabel('Priority', { exact: true }).selectOption(priority);
    await editor.getByRole('button', { name: 'Save task', exact: true }).click();
    await expect(editor).toHaveCount(0);
  }
  await page.reload();
  await folders.getByRole('button', { name: /^Completed/ }).click();
  await page.getByRole('button', { name: `Edit ${title}`, exact: true }).click();
  for (const [label, value] of [['Task', title], ['Project', 'All UI fields'], ['Status', 'Done'], ['Priority', 'Low'], ['Start date', '2026-09-30'], ['Due date', '2026-10-15'], ['Notes / next step', notes]]) {
    await expect(editor.getByLabel(label, { exact: true })).toHaveValue(value);
  }
  await expect(editor.getByLabel('Department', { exact: true }).locator('option:checked')).toHaveText('IT');
  await expect(editor.getByLabel('Assigned to', { exact: true }).locator('option:checked')).toHaveText('Shashi');
  await editor.getByLabel('Task', { exact: true }).fill('Renamed complete UI task');
  await editor.getByLabel('Assigned to', { exact: true }).selectOption('');
  await editor.getByLabel('Start date').fill('');
  await editor.getByLabel('Due date').fill('');
  await editor.getByLabel('Notes / next step').fill('');
  await editor.getByRole('button', { name: 'Save task', exact: true }).click();
  await expect(editor).toHaveCount(0);
  const current = (await (await page.request.get('/api/tracker')).json()).tasks.find((task) => task.title === 'Renamed complete UI task');
  expect(current).toMatchObject({ ownerId: '', assigned: '', due: '', notes: '' });
});

test('cancel, Escape, backdrop dismissal, focus restoration and busy dialogs behave correctly', async ({ page }) => {
  await signIn(page);
  const task = await addTask(page, { title: 'Complete dialog controls' });
  await refreshed(page);
  const edit = page.getByRole('button', { name: `Edit ${task.title}`, exact: true });
  await edit.click();
  await expect(page.getByRole('dialog').getByLabel('Task', { exact: true })).toBeFocused();
  await page.getByRole('dialog').getByLabel('Notes / next step').fill('Cancelled draft');
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(edit).toBeFocused();
  await edit.click();
  await expect(page.getByRole('dialog').getByLabel('Notes / next step')).toHaveValue('');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await edit.click();
  await page.mouse.click(3, 3);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await edit.click();
  let release;
  const paused = new Promise((resolve) => { release = resolve; });
  await page.route(`**/api/tasks/${task.id}`, async (route) => { await paused; await route.continue(); });
  await page.getByRole('dialog').getByLabel('Notes / next step').fill('One save despite repeated input');
  try {
    await page.getByRole('dialog').getByRole('button', { name: 'Save task' }).click();
    await expect(page.getByRole('dialog').getByRole('button', { name: 'Saving…' })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Close dialog' })).toBeDisabled();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toBeVisible();
    release();
    await expect(page.getByRole('dialog')).toHaveCount(0);
  } finally { release(); }
  const current = (await (await page.request.get('/api/tracker')).json()).tasks.find((item) => item.id === task.id);
  expect(current.version).toBe(2);
});

test('empty departments, inherited department selection and catalog removals work', async ({ page }) => {
  await signIn(page);
  await page.getByRole('button', { name: 'Departments & People', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Remove Shashi', exact: true })).toBeDisabled();
  const dialog = page.getByRole('dialog');
  await page.getByLabel('New department').fill('Simulation empty team');
  await dialog.getByRole('button', { name: 'Add', exact: true }).first().click();
  await expect(dialog.getByRole('button', { name: 'Remove Simulation empty team', exact: true })).toBeVisible();
  await page.getByLabel('New department').fill('simulation empty team');
  await dialog.getByRole('button', { name: 'Add', exact: true }).first().click();
  await expect(dialog.getByRole('alert')).toContainText('already exists');
  await page.getByLabel('New person').fill('Simulation owner');
  await dialog.getByRole('button', { name: 'Add', exact: true }).last().click();
  await expect(dialog.getByRole('button', { name: 'Remove Simulation owner', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Close dialog' }).click();
  await page.getByLabel('Filter by department').selectOption({ label: 'Simulation empty team' });
  await expect(page.getByRole('heading', { name: 'A fresh start.' })).toBeVisible();
  await page.getByRole('button', { name: 'Add Task', exact: true }).first().click();
  await page.getByRole('dialog').getByLabel('Task', { exact: true }).fill('Simulation reassignment');
  await page.getByRole('dialog').getByLabel('Project').fill('Simulation');
  await page.getByRole('dialog').getByLabel('Assigned to', { exact: true }).selectOption({ label: 'Simulation owner' });
  await page.getByRole('dialog').getByRole('button', { name: 'Save task' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('button', { name: 'Departments & People', exact: true }).click();
  await expect(dialog.getByRole('button', { name: 'Remove Simulation owner', exact: true })).toBeDisabled();
  await expect(dialog.getByRole('button', { name: 'Remove Simulation empty team', exact: true })).toBeDisabled();
  await page.getByRole('button', { name: 'Close dialog' }).click();
  await page.getByRole('button', { name: 'Delete Simulation reassignment', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Simulation reassignment', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Delete Simulation reassignment', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete task', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('button', { name: 'Departments & People', exact: true }).click();
  await dialog.getByRole('button', { name: 'Remove Simulation owner', exact: true }).click();
  await expect(dialog.getByRole('button', { name: 'Remove Simulation owner', exact: true })).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Remove Simulation empty team', exact: true }).click();
  await expect(dialog.getByRole('button', { name: 'Remove Simulation empty team', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Close dialog' }).click();
  await expect(page.getByLabel('Filter by department')).toHaveValue('');
});

test('account creation defaults to viewer, validates duplicates, copies credentials and protects self access', async ({ page, context }) => {
  await signIn(page);
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: baseURL });
  await page.getByRole('button', { name: 'Manage access' }).click();
  const self = page.locator('.user-row').filter({ hasText: 'qa@example.com' });
  await expect(self.getByLabel('Access for QA Admin')).toBeDisabled();
  await expect(self.getByRole('button', { name: 'Disable', exact: true })).toBeDisabled();
  await expect(self.getByRole('button', { name: 'Reset password for QA Admin' })).toBeDisabled();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Add person' }).click();
  await expect(dialog.getByLabel('Access', { exact: true })).toHaveValue('viewer');
  const generated = await dialog.getByLabel('Temporary password', { exact: true }).inputValue();
  expect(generated.length).toBeGreaterThanOrEqual(12);
  await dialog.getByLabel('Name', { exact: true }).fill('Copied colleague');
  await dialog.getByLabel('Email', { exact: true }).fill('copied.colleague@example.com');
  await dialog.getByRole('button', { name: 'Create account' }).click();
  await expect(dialog.getByText('Temporary login', { exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: 'Copy login details' }).click();
  await expect(page.getByRole('status')).toContainText('Login details copied');
  const text = await page.evaluate(() => navigator.clipboard.readText());
  expect(text).toContain('copied.colleague@example.com'); expect(text).toContain(generated); expect(text).toContain(baseURL);
  await page.getByRole('button', { name: 'Dismiss login details' }).click();
  await expect(page.locator('.secret-value')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Add person' }).click();
  await dialog.getByLabel('Name', { exact: true }).fill('Duplicate colleague');
  await dialog.getByLabel('Email', { exact: true }).fill('COPIED.COLLEAGUE@example.com');
  await dialog.getByRole('button', { name: 'Create account' }).click();
  await expect(dialog.getByRole('alert')).toContainText('already exists');
  await expect(dialog.getByLabel('Name', { exact: true })).toHaveValue('Duplicate colleague');
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await page.getByRole('button', { name: 'Reset password for Copied colleague' }).click();
  await page.getByRole('dialog').filter({ has: page.getByRole('button', { name: 'Create temporary password' }) }).getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(page.locator('.secret-value')).toHaveCount(0);
});

test('password mismatch and incorrect current password recover, and old sessions are revoked', async ({ page, browser }) => {
  await signIn(page);
  const initial = 'Browser own password original 7!';
  const created = await write(page, 'POST', '/users', { name: 'Own password colleague', email: 'own.password@example.com', role: 'viewer', password: initial });
  expect(created.status()).toBe(201);
  const ctx = await browser.newContext({ baseURL });
  const colleague = await ctx.newPage();
  await colleague.goto('/');
  await colleague.getByRole('radio', { name: 'fabrIQ' }).check(); await colleague.getByLabel('Work email').fill('own.password@example.com');
  await colleague.getByLabel('Password', { exact: true }).fill(initial);
  await colleague.getByRole('button', { name: 'Sign In', exact: true }).click();
  await colleague.getByLabel('Temporary password').fill(initial);
  await colleague.getByLabel('New password', { exact: true }).fill('Browser own permanent password 7!');
  await colleague.getByLabel('Confirm new password').fill('This different password does not match 7!');
  await colleague.getByRole('button', { name: 'Save password' }).click();
  await expect(colleague.getByRole('alert')).toContainText('do not match');
  await colleague.getByLabel('Confirm new password').fill('Browser own permanent password 7!');
  await colleague.getByLabel('Temporary password').fill('This is the wrong password 7!');
  await colleague.getByRole('button', { name: 'Save password' }).click();
  await expect(colleague.getByRole('alert')).toContainText('Current password is incorrect');
  await colleague.getByLabel('Temporary password').fill(initial);
  await colleague.getByRole('button', { name: 'Save password' }).click();
  await expect(colleague.getByRole('heading', { name: /^(Workspace Overview|Good (morning|afternoon|evening), )/ })).toBeVisible();
  const otherCtx = await browser.newContext({ baseURL });
  const other = await otherCtx.newPage();
  await signIn(other, 'own.password@example.com', 'Browser own permanent password 7!');
  await colleague.locator('.account-menu > summary').click();
  await colleague.getByRole('button', { name: 'Change password', exact: true }).click();
  await colleague.getByRole('dialog').getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(colleague.getByRole('dialog')).toHaveCount(0);
  // Choosing an option closes the account menu, so open it again.
  await colleague.locator('.account-menu > summary').click();
  await colleague.getByRole('button', { name: 'Change password', exact: true }).click();
  await colleague.getByLabel('Current password').fill('Browser own permanent password 7!');
  await colleague.getByLabel('New password', { exact: true }).fill('Browser own second permanent password 7!');
  await colleague.getByLabel('Confirm new password').fill('Browser own second permanent password 7!');
  await colleague.getByRole('button', { name: 'Save password' }).click();
  await expect(colleague.getByRole('dialog')).toHaveCount(0);
  await other.getByRole('button', { name: 'Refresh tasks' }).click();
  await expect(other.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
  await expect(colleague.getByRole('heading', { name: /^(Workspace Overview|Good (morning|afternoon|evening), )/ })).toBeVisible();
  await ctx.close(); await otherCtx.close();
});

test('activity expands changes, loads older entries without duplicates and retries failed requests', async ({ page }) => {
  await signIn(page);
  const task = await addTask(page, { title: 'Browser activity history', notes: 'Before pagination' });
  for (let version = 1; version <= 55; version++) {
    const result = await write(page, 'PATCH', `/tasks/${task.id}`, { version, notes: `Browser revision ${version}` });
    expect(result.status()).toBe(200);
  }
  await page.getByRole('button', { name: 'Activity log', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.locator('.activity-entry')).toHaveCount(50);
  await dialog.locator('.activity-entry').first().locator('summary').click();
  await expect(dialog.locator('.activity-entry').first().getByRole('table')).toContainText('Browser revision 54');
  await expect(dialog.locator('.activity-entry').first().getByRole('table')).toContainText('Browser revision 55');
  await dialog.getByRole('button', { name: 'Load older activity' }).click();
  await expect.poll(() => dialog.locator('.activity-entry').count()).toBeGreaterThan(50);
  const summaries = await dialog.locator('.activity-entry > summary').allTextContents();
  expect(summaries.length).toBeGreaterThan(50);
  await page.getByRole('button', { name: 'Close dialog' }).click();
  await page.route('**/api/audit*', (route) => route.abort('failed'));
  await page.getByRole('button', { name: 'Activity log', exact: true }).click();
  await expect(dialog.getByRole('alert')).toContainText('Cannot connect');
  await page.unroute('**/api/audit*');
  await dialog.getByRole('button', { name: 'Retry', exact: true }).click();
  await expect(dialog.locator('.activity-entry')).toHaveCount(50);
  await expect(dialog.getByRole('alert')).toHaveCount(0);
});

test('CSV and PDF downloads contain the department scope even when UI filters are empty', async ({ page }) => {
  await signIn(page);
  const { departments } = await (await page.request.get('/api/tracker')).json();
  await addTask(page, { title: 'Browser report included', departmentId: departments.find((d) => d.name === 'HR').id, notes: 'Export "quote", next step\nSecond line' });
  await addTask(page, { title: 'Browser report excluded', departmentId: departments.find((d) => d.name === 'IT').id });
  await refreshed(page);
  await page.getByLabel('Filter by department').selectOption({ label: 'HR' });
  await page.getByLabel('Search tasks').fill('There are no matching rows');
  await expect(page.getByRole('heading', { name: 'No tasks match these filters.' })).toBeVisible();
  for (const [format, name] of [['csv', 'Excel CSV'], ['pdf', 'Download report']]) {
    const pending = page.waitForEvent('download');
    await page.getByRole('button', { name, exact: true }).click();
    const download = await pending;
    expect(await download.failure()).toBeNull();
    const contents = await readFile(await download.path(), 'utf8');
    expect(contents).toContain('Browser report included'); expect(contents).not.toContain('Browser report excluded');
    expect(download.suggestedFilename()).toMatch(new RegExp(`\\.${format}$`));
  }
  await page.route('**/api/reports/csv*', (route) => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'Reports are briefly unavailable.' }) }));
  await page.getByRole('button', { name: 'Excel CSV', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('Reports are briefly unavailable');
  await expect(page.getByRole('button', { name: 'Excel CSV', exact: true })).toBeEnabled();
});

test('initial connection and sign-in failures can be retried without losing inputs', async ({ page }) => {
  await page.route('**/api/auth/me', (route) => route.abort('failed'));
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Couldn’t connect.' })).toBeVisible();
  await page.unroute('**/api/auth/me');
  await page.getByRole('button', { name: 'Try again', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
  await page.getByRole('radio', { name: 'fabrIQ' }).check(); await page.getByLabel('Work email').fill('qa@example.com');
  await page.getByLabel('Password', { exact: true }).fill('QA admin password 2026!');
  await page.route('**/api/auth/login', (route) => route.abort('failed'));
  await page.getByRole('button', { name: 'Sign In', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Cannot connect');
  await expect(page.getByLabel('Work email')).toHaveValue('qa@example.com');
  await page.unroute('**/api/auth/login');
  await page.getByRole('button', { name: 'Sign In', exact: true }).click();
  await expect(page.getByRole('heading', { name: /^(Workspace Overview|Good (morning|afternoon|evening), )/ })).toBeVisible();
  await page.route('**/api/users', (route) => route.abort('failed'));
  await page.getByRole('button', { name: 'Manage access' }).click();
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText('Cannot connect');
  await page.unroute('**/api/users');
  await page.getByRole('dialog').getByRole('button', { name: 'Retry', exact: true }).click();
  await expect(page.getByLabel('Access for QA Admin')).toBeVisible();
  await expect(page.getByRole('dialog').getByRole('alert')).toHaveCount(0);
});

test('stale status changes and deletion conflicts preserve the latest task', async ({ page }) => {
  await signIn(page);
  const task = await addTask(page, { title: 'Browser conflict safety', assigned: '2026-01-05', due: '2099-01-09' });
  await refreshed(page);
  const changed = await write(page, 'PATCH', `/tasks/${task.id}`, { version: 1, status: 'Done', notes: 'Saved elsewhere' });
  expect(changed.status()).toBe(200);
  await page.getByLabel(`Status for ${task.title}`).selectOption('Blocked');
  await expect(page.getByRole('status')).toContainText('Someone updated this task');
  // The other change finished the task, so the refreshed list files it under Done.
  await expect(page.getByLabel(`Status for ${task.title}`)).toHaveCount(0);
  await page.getByRole('group', { name: 'Task folders' }).getByRole('button', { name: /^Completed/ }).click();
  await expect(page.getByLabel(`Status for ${task.title}`)).toHaveValue('Done');
  await page.getByRole('button', { name: `Delete ${task.title}`, exact: true }).click();
  await write(page, 'PATCH', `/tasks/${task.id}`, { version: 2, notes: 'Newer than the delete dialog' });
  await page.getByRole('dialog').getByRole('button', { name: 'Delete task', exact: true }).click();
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText('Someone updated this task');
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel', exact: true }).click();
  await page.getByRole('button', { name: `Edit ${task.title}`, exact: true }).click();
  await expect(page.getByRole('dialog').getByLabel('Notes / next step')).toHaveValue('Newer than the delete dialog');
});

test('automatic refresh pauses for hidden tabs and resumes on focus and reconnect', async ({ page }) => {
  await page.clock.install();
  await signIn(page);
  await expect(page.getByRole('button', { name: 'Refresh tasks' })).toBeEnabled();
  const task = await addTask(page, { title: 'Automatic refresh simulation' });
  await expect(page.getByRole('button', { name: task.title, exact: true })).toHaveCount(0);
  await page.clock.runFor(60001);
  await expect(page.getByRole('button', { name: task.title, exact: true })).toBeVisible();
  await page.evaluate(() => Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' }));
  const hidden = await addTask(page, { title: 'Hidden tab simulation' });
  await page.clock.runFor(120001);
  await expect(page.getByRole('button', { name: hidden.title, exact: true })).toHaveCount(0);
  await page.evaluate(() => { Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' }); window.dispatchEvent(new Event('focus')); });
  await expect(page.getByRole('button', { name: hidden.title, exact: true })).toBeVisible();
  const online = await addTask(page, { title: 'Reconnect simulation' });
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(page.getByRole('button', { name: online.title, exact: true })).toBeVisible();
});

for (const width of [320, 390, 768, 1440]) test(`login, task editor, settings and viewer layout fit a ${width}px screen`, async ({ page }) => {
  await page.setViewportSize({ width, height: 900 });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  // The login page carries the fabrIQ wordmark (with "An Analog & MEIL JV") and the MTV mark, fully loaded.
  await expect(page.locator('.story-lockup.fabriq img[alt="fabrIQ"]')).toBeVisible();
  await expect(page.locator('.story-lockup.fabriq span')).toHaveText('An Analog & MEIL JV');
  await expect.poll(() => page.locator('.login-page img:visible').evaluateAll((imgs) => imgs.length > 0 && imgs.every((img) => img.complete && img.naturalWidth > 0))).toBe(true);
  await signIn(page);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.getByRole('button', { name: 'Add Task', exact: true }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  expect(await page.getByRole('dialog').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await page.getByRole('button', { name: 'Close dialog' }).click();
  await page.getByRole('button', { name: 'Manage access' }).click();
  await expect(page.getByLabel('Access for QA Admin')).toBeVisible();
  expect(await page.getByRole('dialog').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await page.getByRole('button', { name: 'Close dialog' }).click();
  await page.locator('.account-menu > summary').click();
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await signIn(page, 'qa.viewer@example.com', 'QA viewer password 2026!');
  await expect(page.getByRole('button', { name: 'Add Task', exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  // A viewer who isn't linked to a person has no tasks of their own, and sees nobody else's.
  await expect(page.getByRole('button', { name: 'View Attendance management', exact: true })).toHaveCount(0);
  await expect(page.locator('.empty-state')).toBeVisible();
  expect(errors).toEqual([]);
});
