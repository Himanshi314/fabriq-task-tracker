import { test, expect } from '@playwright/test';

async function signIn(page, email = 'qa@example.com', password = 'QA admin password 2026!') {
  await page.goto('/');
  await page.getByRole('radio', { name: 'fabrIQ' }).check(); await page.getByLabel('Work email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign In', exact: true }).click();
  await expect(page.getByRole('heading', { name: /^(Workspace Overview|Good (morning|afternoon|evening), )/ })).toBeVisible();
}

async function write(page, method, endpoint, body = {}) {
  const me = await page.request.get('/api/auth/me');
  const { csrfToken } = await me.json();
  return page.request.fetch(`/api${endpoint}`, { method, headers: { 'X-CSRF-Token': csrfToken }, data: body });
}

async function addTask(page, patch = {}) {
  const tracker = await (await page.request.get('/api/tracker')).json();
  const response = await write(page, 'POST', '/tasks', {
    title: 'QA task', departmentId: tracker.departments.find((item) => item.name === 'HR').id,
    workstream: 'Local QA', status: 'Not started', priority: 'Medium', ownerId: tracker.owners.find((item) => item.name === 'Shashi').id,
    assigned: patch.status === 'Done' ? '2026-01-05' : '', due: patch.status === 'Done' ? '2026-01-09' : '', notes: '', ...patch,
  });
  expect(response.status()).toBe(201);
  return (await response.json()).task;
}

test('search, owner/status filters, due-date alerts and empty results work together', async ({ page }) => {
  await signIn(page);
  const tracker = await (await page.request.get('/api/tracker')).json();
  const yesterday = new Date(Date.parse(`${tracker.today}T00:00:00Z`) - 86400000).toISOString().slice(0, 10);
  const blocked = await addTask(page, { title: 'QA blocked vendor', status: 'Blocked', due: yesterday, notes: 'Unique searchable supplier note' });
  const missing = await addTask(page, { title: 'QA unassigned follow-up', departmentId: tracker.departments.find((item) => item.name === 'Admin').id, ownerId: '' });
  await addTask(page, { title: 'QA completed past-due task', status: 'Done', due: yesterday });
  await page.getByRole('button', { name: 'Refresh tasks' }).click();
  const title = (text) => page.getByRole('button', { name: text, exact: true });

  await page.getByLabel('Search tasks').fill('Unique searchable supplier note');
  await expect(title(blocked.title)).toBeVisible();
  await expect(title(missing.title)).toHaveCount(0);
  await page.getByRole('button', { name: 'Clear filters', exact: true }).click();
  await page.getByLabel('Filter by assignee').selectOption('unassigned');
  await expect(title(missing.title)).toBeVisible();
  await expect(title(blocked.title)).toHaveCount(0);
  await page.getByRole('button', { name: 'Clear filters', exact: true }).click();
  // A status card opens its tasks in a window; "Show in the task list" filters the list instead.
  await page.getByRole('button', { name: /^Blocked\s/ }).click();
  const statusWindow = page.getByRole('dialog');
  await expect(statusWindow.getByRole('button', { name: blocked.title, exact: true })).toBeVisible();
  await expect(statusWindow.getByRole('button', { name: missing.title, exact: true })).toHaveCount(0);
  await statusWindow.getByRole('button', { name: 'Show in the task list' }).click();
  await expect(title(blocked.title)).toBeVisible();
  await expect(title(missing.title)).toHaveCount(0);
  await page.getByRole('button', { name: 'Clear filters', exact: true }).click();
  await page.locator('.attention-band').getByRole('button', { name: /Overdue Tasks?/ }).click();
  await expect(title(blocked.title)).toBeVisible();
  await expect(title('QA completed past-due task')).toHaveCount(0);
  await page.getByRole('button', { name: 'Clear filters', exact: true }).click();
  await page.getByRole('button', { name: /Without a Due Date/ }).click();
  await expect(title(missing.title)).toBeVisible();
  await expect(title(blocked.title)).toHaveCount(0);
  await page.getByRole('button', { name: 'Clear filters', exact: true }).click();
  await page.getByLabel('Filter by department').selectOption({ label: 'HR' });
  await expect(title(blocked.title)).toBeVisible();
  await expect(title(missing.title)).toHaveCount(0);
  await page.getByLabel('Search tasks').fill('There is no such task in this tracker');
  await expect(page.getByRole('heading', { name: 'No tasks match these filters.' })).toBeVisible();
  // This checks the same action when both the toolbar and empty-state offer it.
  await page.getByRole('button', { name: 'Clear filters', exact: true }).first().click();
  await expect(title(blocked.title)).toBeVisible();
});

test('two admins resolve a conflicting edit without losing the unsaved draft', async ({ page, browser }) => {
  await signIn(page);
  const task = await addTask(page, { title: 'QA simultaneous edit', notes: 'Original note' });
  await page.getByRole('button', { name: 'Refresh tasks' }).click();
  await page.getByRole('button', { name: `Edit ${task.title}`, exact: true }).click();
  await page.getByRole('dialog').getByLabel('Notes / next step').fill('My unsaved draft');

  const otherContext = await browser.newContext({ baseURL: 'http://127.0.0.1:3002' });
  const other = await otherContext.newPage();
  await signIn(other);
  await other.getByRole('button', { name: `Edit ${task.title}`, exact: true }).click();
  await other.getByRole('dialog').getByLabel('Notes / next step').fill('Another admin saved this first');
  await other.getByRole('dialog').getByRole('button', { name: 'Save task' }).click();
  await expect(other.getByRole('dialog')).toHaveCount(0);

  await page.getByRole('dialog').getByRole('button', { name: 'Save task' }).click();
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText('Someone updated this task');
  await expect(page.getByRole('dialog').getByLabel('Notes / next step')).toHaveValue('My unsaved draft');
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Save task' })).toBeDisabled();
  await page.getByRole('button', { name: 'Load latest task' }).click();
  await expect(page.getByRole('dialog').getByLabel('Notes / next step')).toHaveValue('Another admin saved this first');
  await page.getByRole('dialog').getByLabel('Notes / next step').fill('Reviewed both updates');
  await page.getByRole('dialog').getByRole('button', { name: 'Save task' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const current = await (await page.request.get('/api/tracker')).json();
  expect(current.tasks.find((item) => item.id === task.id).notes).toBe('Reviewed both updates');
  await otherContext.close();
});

test('failed saves retain the draft, refresh errors recover, and expired sessions return to login', async ({ page }) => {
  await signIn(page);
  const task = await addTask(page, { title: 'QA network recovery', notes: 'Before the connection dropped' });
  await page.getByRole('button', { name: 'Refresh tasks' }).click();
  await page.getByRole('button', { name: `Edit ${task.title}`, exact: true }).click();
  await page.getByRole('dialog').getByLabel('Notes / next step').fill('Retain this draft while offline');
  await page.route('**/api/tasks/*', (route) => route.abort('failed'));
  await page.getByRole('dialog').getByRole('button', { name: 'Save task' }).click();
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText('Cannot connect');
  await expect(page.getByRole('dialog').getByLabel('Notes / next step')).toHaveValue('Retain this draft while offline');
  await page.unroute('**/api/tasks/*');
  await page.getByRole('dialog').getByRole('button', { name: 'Save task' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await page.route('**/api/tracker', (route) => route.abort('failed'));
  await page.getByRole('button', { name: 'Refresh tasks' }).click();
  await expect(page.getByRole('alert')).toContainText('Showing the last loaded tasks');
  await expect(page.getByRole('button', { name: task.title, exact: true })).toBeVisible();
  await page.unroute('**/api/tracker');
  await page.getByRole('button', { name: 'Retry', exact: true }).click();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await page.context().clearCookies();
  await page.getByRole('button', { name: 'Refresh tasks' }).click();
  await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
  await expect(page.getByText('Your session ended. Please sign in again.')).toBeVisible();
});

test('task validation and literal text handling prevent bad dates and script execution', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await signIn(page);
  await page.getByRole('button', { name: 'Add Task', exact: true }).click();
  const editor = page.getByRole('dialog');
  await editor.getByLabel('Task', { exact: true }).fill('   ');
  await editor.getByLabel('Project').fill('Local QA');
  await editor.getByRole('button', { name: 'Save task' }).click();
  await expect(editor.getByRole('alert')).toContainText('Task title is required');
  await editor.getByLabel('Task', { exact: true }).fill('QA validation');
  await editor.getByLabel('Start date').fill('2026-10-05');
  await editor.getByLabel('Due date').fill('2026-10-01');
  await editor.getByRole('button', { name: 'Save task' }).click();
  expect(await editor.getByLabel('Due date').evaluate((input) => input.validity.rangeUnderflow)).toBe(true);
  await editor.getByLabel('Due date').fill('2026-10-10');
  const literal = '<img src=x onerror="window.qaScriptExecuted=true">';
  await editor.getByLabel('Notes / next step').fill(literal);
  await editor.getByRole('button', { name: 'Save task' }).click();
  await expect(editor).toHaveCount(0);
  expect(await page.evaluate(() => window.qaScriptExecuted)).toBeUndefined();
  await page.getByRole('button', { name: 'Edit QA validation', exact: true }).click();
  await expect(page.getByRole('dialog').getByLabel('Notes / next step')).toHaveValue(literal);
  expect(errors).toEqual([]);
});

test('deleting during a refresh clears the spinner and ignores the old response', async ({ page }) => {
  await signIn(page);
  const task = await addTask(page, { title: 'QA delete during refresh' });
  await page.getByRole('button', { name: 'Refresh tasks' }).click();
  await expect(page.getByRole('button', { name: task.title, exact: true })).toBeVisible();
  let captured;
  let release;
  const responseCaptured = new Promise((resolve) => { captured = resolve; });
  const responseReleased = new Promise((resolve) => { release = resolve; });
  await page.route('**/api/tracker', async (route) => {
    const response = await route.fetch();
    captured();
    await responseReleased;
    await route.fulfill({ response });
  });
  try {
    await page.getByRole('button', { name: 'Refresh tasks' }).click();
    await responseCaptured;
    await page.getByRole('button', { name: `Delete ${task.title}`, exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Delete task', exact: true }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Refresh tasks' })).toBeEnabled();
    const returned = page.waitForResponse('**/api/tracker');
    release();
    await returned;
    await page.unroute('**/api/tracker');
    await expect(page.getByRole('button', { name: task.title, exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: 'Refresh tasks' }).click();
    await expect(page.getByRole('button', { name: 'Refresh tasks' })).toBeEnabled();
    await expect(page.getByRole('button', { name: task.title, exact: true })).toHaveCount(0);
  } finally { release(); }
});

test('account promotion, disabling, password reset and logout work in the browser', async ({ page, browser }) => {
  await signIn(page);
  const email = 'qa.colleague@example.com';
  const originalPassword = 'QA colleague original password 7!';
  const created = await write(page, 'POST', '/users', { name: 'QA Colleague', email, role: 'viewer', password: originalPassword });
  expect(created.status()).toBe(201);
  const id = (await created.json()).user.id;
  const viewerContext = await browser.newContext({ baseURL: 'http://127.0.0.1:3002' });
  const viewer = await viewerContext.newPage();
  await viewer.goto('/');
  await viewer.getByRole('radio', { name: 'fabrIQ' }).check(); await viewer.getByLabel('Work email').fill(email);
  await viewer.getByLabel('Password', { exact: true }).fill(originalPassword);
  await viewer.getByRole('button', { name: 'Sign In', exact: true }).click();
  await viewer.getByLabel('Temporary password').fill(originalPassword);
  await viewer.getByLabel('New password', { exact: true }).fill('QA colleague changed password 7!');
  await viewer.getByLabel('Confirm new password').fill('QA colleague changed password 7!');
  await viewer.getByRole('button', { name: 'Save password' }).click();
  await expect(viewer.getByRole('heading', { name: /^(Workspace Overview|Good (morning|afternoon|evening), )/ })).toBeVisible();
  await expect(viewer.getByRole('button', { name: 'Add Task', exact: true })).toHaveCount(0);

  await page.getByRole('button', { name: 'Manage access' }).click();
  await page.getByLabel('Access for QA Colleague').selectOption('admin');
  await expect(page.getByLabel('Access for QA Colleague')).toHaveValue('admin');
  await viewer.getByRole('button', { name: 'Refresh tasks' }).click();
  await expect(viewer.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
  await signIn(viewer, email, 'QA colleague changed password 7!');
  await expect(viewer.getByRole('button', { name: 'Add Task', exact: true })).toBeVisible();
  const row = page.locator('.user-row').filter({ hasText: email });
  await row.getByRole('button', { name: 'Disable', exact: true }).click();
  await expect(row.getByRole('button', { name: 'Enable', exact: true })).toBeVisible();
  await viewer.getByRole('button', { name: 'Refresh tasks' }).click();
  await expect(viewer.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
  await viewer.getByRole('radio', { name: 'fabrIQ' }).check(); await viewer.getByLabel('Work email').fill(email);
  await viewer.getByLabel('Password', { exact: true }).fill('QA colleague changed password 7!');
  await viewer.getByRole('button', { name: 'Sign In', exact: true }).click();
  await expect(viewer.getByRole('alert')).toContainText('Email or password is incorrect');
  await row.getByRole('button', { name: 'Enable', exact: true }).click();
  await expect(row.getByRole('button', { name: 'Disable', exact: true })).toBeVisible();
  await page.getByLabel('Access for QA Colleague').selectOption('viewer');
  await expect(page.getByLabel('Access for QA Colleague')).toHaveValue('viewer');
  await row.getByRole('button', { name: 'Reset password for QA Colleague' }).click();
  await page.getByRole('button', { name: 'Create temporary password' }).click();
  await expect(page.locator('.secret-value')).toBeVisible();
  const resetPassword = await page.locator('.secret-value').textContent();
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await viewer.getByLabel('Password', { exact: true }).fill(resetPassword);
  await viewer.getByRole('button', { name: 'Sign In', exact: true }).click();
  await expect(viewer.getByRole('heading', { name: 'Make it your password.' })).toBeVisible();
  await viewer.getByLabel('Temporary password').fill(resetPassword);
  await viewer.getByLabel('New password', { exact: true }).fill('QA colleague final password 7!');
  await viewer.getByLabel('Confirm new password').fill('QA colleague final password 7!');
  await viewer.getByRole('button', { name: 'Save password' }).click();
  await expect(viewer.getByRole('button', { name: 'Add Task', exact: true })).toHaveCount(0);
  await expect(viewer.getByRole('heading', { name: /^(Workspace Overview|Good (morning|afternoon|evening), )/ })).toBeVisible();
  await viewer.locator('.account-menu > summary').click();
  await viewer.getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(viewer.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
  expect((await viewer.request.get('/api/tracker')).status()).toBe(401);
  expect(id).toBeTruthy();
  await viewerContext.close();
});

test('archiving moves a task to the Archived folder, keeps who assigned it, and restoring brings it back', async ({ page }) => {
  await signIn(page);
  const task = await addTask(page, { title: 'QA retired workstream task', notes: 'No longer needed' });
  await page.getByRole('button', { name: 'Refresh tasks' }).click();
  const folders = page.getByRole('group', { name: 'Task folders' });
  const title = page.getByRole('button', { name: task.title, exact: true });
  await expect(title).toBeVisible();
  await page.getByRole('button', { name: `Archive ${task.title}`, exact: true }).click();
  await expect(page.getByRole('status')).toContainText('Task archived');
  await expect(title).toHaveCount(0);

  await folders.getByRole('button', { name: /^Archived/ }).click();
  await expect(page.getByRole('heading', { name: /^Archived Tasks/ })).toBeVisible();
  await expect(title).toBeVisible();
  await expect(page.getByRole('button', { name: 'Add Task', exact: true })).toHaveCount(0);
  await expect(page.getByLabel(`Status for ${task.title}`)).toHaveCount(0);
  await title.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('Assigned by: QA Admin')).toBeVisible();
  await expect(dialog.getByText(/^Archived .+ by QA Admin\./)).toBeVisible();
  await dialog.getByRole('button', { name: 'Restore task', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(title).toHaveCount(0);
  await folders.getByRole('button', { name: /^Active/ }).click();
  await expect(title).toBeVisible();
  await expect(page.getByLabel(`Status for ${task.title}`)).toBeVisible();

  await page.getByRole('button', { name: `Archive ${task.title}`, exact: true }).click();
  await expect(title).toHaveCount(0);
  await folders.getByRole('button', { name: /^Archived/ }).click();
  await page.getByRole('button', { name: `Restore ${task.title}`, exact: true }).click();
  await expect(title).toHaveCount(0);
  const current = (await (await page.request.get('/api/tracker')).json()).tasks.find((item) => item.id === task.id);
  expect(current.archivedAt).toBe('');
  expect((await write(page, 'DELETE', `/tasks/${task.id}`, { version: current.version })).status()).toBe(204);
});

test('done tasks move to the Done folder, still count towards progress, and return when reopened', async ({ page }) => {
  await signIn(page);
  const department = (await (await write(page, 'POST', '/departments', { name: 'QA Done folder' })).json()).item;
  const first = await addTask(page, { title: 'QA pack the welcome kit', departmentId: department.id, workstream: 'Welcome', assigned: '2026-01-05', due: '2099-01-09' });
  const second = await addTask(page, { title: 'QA book the welcome lunch', departmentId: department.id, workstream: 'Welcome', assigned: '2026-01-05', due: '2099-01-09' });
  await page.getByRole('button', { name: 'Refresh tasks' }).click();
  await page.getByLabel('Filter by department').selectOption({ label: 'QA Done folder' });
  const folders = page.getByRole('group', { name: 'Task folders' });
  const folder = (name, count) => folders.getByRole('button', { name: new RegExp(`^${name}\\s*${count}$`) });
  const summary = page.getByRole('region', { name: 'Progress summary' });
  const title = (task) => page.getByRole('button', { name: task.title, exact: true });
  await expect(folder('Active', 2)).toHaveAttribute('aria-pressed', 'true');
  await expect(folder('Completed', 0)).toBeVisible();

  await page.getByLabel(`Status for ${first.title}`).selectOption('Done');
  await expect(page.getByRole('status')).toContainText('Task moved to Completed.');
  await expect(page.locator('.confetti span')).toHaveCount(26);
  await expect(page.locator('.confetti')).toHaveCount(0, { timeout: 3000 });
  await expect(title(first)).toHaveCount(0);
  await expect(title(second)).toBeVisible();
  await expect(folder('Active', 1)).toBeVisible();
  // The list opens person by person; the project view counts the same tasks by project.
  await expect(page.getByRole('button', { name: 'People', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Projects', exact: true }).click();
  await expect(page.locator('.workstream-heading', { hasText: 'Welcome' })).toContainText('1 of 2 Completed');
  // A project's tasks fold away under its heading, like a person's.
  await page.getByRole('button', { name: 'Hide Welcome tasks' }).click();
  await expect(page.locator('.workstream.folded .workstream-heading', { hasText: 'Welcome' })).toBeVisible();
  await page.getByRole('button', { name: 'Show Welcome tasks' }).click();
  await expect(page.locator('.workstream.folded')).toHaveCount(0);
  await page.getByLabel('Filter by project').selectOption('Welcome');
  await expect(page.locator('.workstream-heading')).toHaveCount(1);
  await page.getByLabel('Filter by project').selectOption('');
  await page.getByRole('button', { name: 'People', exact: true }).click();
  await expect(page.locator('.person-heading').first()).toBeVisible();
  await expect(summary).toContainText('1 of 2 Tasks Completed');

  // The Done status card opens its tasks; from there they can be shown in the Completed folder.
  await summary.getByRole('button', { name: /^Completed/ }).click();
  await expect(page.getByRole('dialog').getByRole('button', { name: first.title, exact: true })).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: 'Show in the task list' }).click();
  await expect(folder('Completed', 1)).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('heading', { name: /^Completed Tasks/ })).toBeVisible();
  await expect(title(first)).toBeVisible();
  await expect(title(second)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Add Task', exact: true })).toHaveCount(0);
  await title(first).click();
  const editor = page.getByRole('dialog');
  await editor.getByLabel('Status', { exact: true }).selectOption('Blocked');
  await expect(editor.getByText('Saving reopens it and moves it back to Active.')).toBeVisible();
  // Closing with unsaved changes asks first.
  page.once('dialog', (dialog) => { expect(dialog.message()).toBe('Discard your unsaved changes?'); dialog.accept(); });
  await page.getByRole('button', { name: 'Close dialog' }).click();
  await expect(editor).toBeHidden();
  await folder('Active', 1).click();
  await expect(folder('Active', 1)).toHaveAttribute('aria-pressed', 'true');

  await page.getByLabel(`Status for ${second.title}`).selectOption('Done');
  await expect(page.getByRole('heading', { name: 'All done here.' })).toBeVisible();
  await expect(summary).toContainText('All 2 Tasks Completed');
  await page.getByRole('button', { name: 'View completed tasks', exact: true }).click();
  await expect(title(first)).toBeVisible();
  await expect(title(second)).toBeVisible();

  await page.getByLabel(`Status for ${first.title}`).selectOption('In progress');
  await expect(page.getByRole('status')).toContainText('Task reopened and moved back to Active.');
  await expect(title(first)).toHaveCount(0);

  // Archiving and restoring a finished task keeps it in Done.
  await page.getByRole('button', { name: `Archive ${second.title}`, exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Nothing completed yet.' })).toBeVisible();
  await folder('Archived', 1).click();
  await page.getByRole('button', { name: `Restore ${second.title}`, exact: true }).click();
  await expect(page.getByRole('status')).toContainText('Task restored to Done.');
  await folder('Completed', 1).click();
  await expect(title(second)).toBeVisible();
  await folder('Active', 1).click();
  await expect(title(first)).toBeVisible();
  await expect(page.getByLabel(`Status for ${first.title}`)).toHaveValue('In progress');

  for (const task of (await (await page.request.get('/api/tracker')).json()).tasks.filter((item) => item.departmentId === department.id)) {
    expect((await write(page, 'DELETE', `/tasks/${task.id}`, { version: task.version })).status()).toBe(204);
  }
  expect((await write(page, 'DELETE', `/departments/${department.id}`)).status()).toBe(204);
});

test('a task records who it is waiting on, shows it in the row and the person heading, and resolves without deleting', async ({ page }) => {
  await signIn(page);
  const helper = await write(page, 'POST', '/owners', { name: 'QA Dependency Helper' });
  expect(helper.status()).toBe(201);
  const task = await addTask(page, { title: 'QA waits on a colleague', status: 'In progress' });
  await page.getByRole('button', { name: 'Refresh tasks' }).click();
  const row = page.locator('.task-row').filter({ has: page.getByRole('button', { name: task.title, exact: true }) });
  // Picking "Dependent on others" by hand asks who it is waiting on instead of changing the status.
  await page.getByLabel(`Status for ${task.title}`).selectOption('Dependent on others');
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('Not waiting on anyone.')).toBeVisible();
  await page.getByRole('button', { name: 'Close dialog' }).click();
  await expect(page.getByLabel(`Status for ${task.title}`)).toHaveValue('In progress');
  await row.hover();
  await row.getByRole('button', { name: `Add who ${task.title} is waiting on` }).click();
  await expect(dialog.getByText('Not waiting on anyone.')).toBeVisible();
  await dialog.getByLabel('Waiting on').selectOption({ label: 'QA Dependency Helper' });
  await dialog.getByLabel('Why').fill('Needs the signed vendor form');
  await dialog.getByRole('button', { name: 'Add' }).click();
  await expect(dialog.getByText('Needs the signed vendor form')).toBeVisible();
  await page.getByRole('button', { name: 'Close dialog' }).click();
  await expect(row.getByRole('button', { name: `Waiting on QA Dependency Helper for ${task.title}` })).toBeVisible();
  await expect(page.getByLabel(`Status for ${task.title}`)).toHaveValue('Dependent on others');
  await expect(page.locator('.person-heading', { hasText: 'Shashi' })).toContainText('Waiting on others');
  await expect(page.locator('.person-heading', { hasText: 'QA Dependency Helper' })).toHaveCount(0);

  await row.getByRole('button', { name: `Waiting on QA Dependency Helper for ${task.title}` }).click();
  await dialog.getByRole('button', { name: 'Resolve' }).click();
  await dialog.getByLabel('What happened (optional)').fill('Form received');
  await dialog.getByRole('button', { name: 'Mark resolved' }).click();
  await expect(dialog.getByText('Not waiting on anyone.')).toBeVisible();
  await dialog.getByText('Resolved (1)').click();
  await expect(dialog.getByText('Form received')).toBeVisible();
  await page.getByRole('button', { name: 'Close dialog' }).click();
  await expect(page.getByLabel(`Status for ${task.title}`)).toHaveValue('In progress');
  // Nothing open: the row offers to add again, and the dialog keeps the resolved one as the record.
  await expect(row.getByRole("button", { name: `Add who ${task.title} is waiting on` })).toHaveCount(1);
});
