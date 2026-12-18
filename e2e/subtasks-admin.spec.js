import { test, expect } from '@playwright/test';

// Subtasks (a task is done only when all its subtasks are, and no subtask runs past it), the Admin's
// Organisation view and limited Access screen, grouping by department and one person's overview.
test.use({ baseURL: 'http://127.0.0.1:3004' });

async function superAdmin(page) {
  await page.goto('/');
  await page.getByRole('button', { name: 'Super Admin Sign In' }).click();
  await page.getByLabel('Work email').fill('qa@example.com');
  await page.getByLabel('Password', { exact: true }).fill('QA admin password 2026!');
  await page.getByRole('button', { name: 'Sign In', exact: true }).click();
  await expect(page.getByRole('heading', { name: /^(Workspace Overview|Good (morning|afternoon|evening), )/ })).toBeVisible();
}
async function signUp(browser, email, name) {
  const context = await browser.newContext({ baseURL: 'http://127.0.0.1:3004', viewport: { width: 1366, height: 768 } });
  const page = await context.newPage();
  await page.goto('/');
  await page.getByRole('radio', { name: 'fabrIQ' }).check();
  await page.getByRole('button', { name: 'Create an Account' }).click();
  await page.getByLabel('Work email').fill(email);
  await page.getByLabel(/^Password/).fill(`${name} password 2026!`);
  await page.getByLabel('Confirm password').fill(`${name} password 2026!`);
  await page.getByRole('button', { name: 'Create account' }).click();
  await page.getByLabel('Full name').fill(name);
  await page.getByRole('button', { name: /^Save/ }).click();
  await expect(page.getByRole('heading', { name: /^Good (morning|afternoon|evening), / })).toBeVisible();
  return page;
}
async function signIn(page, email, password) {
  await page.goto('/');
  await page.getByRole('radio', { name: 'fabrIQ' }).check();
  await page.getByLabel('Work email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign In', exact: true }).click();
  await expect(page.getByRole('heading', { name: /^Good (morning|afternoon|evening), / })).toBeVisible();
}
const plusDays = (days) => { const date = new Date(Date.now() + days * 86400000); return date.toISOString().slice(0, 10); };

test('subtasks, the Admin’s Organisation view and a person’s overview', async ({ page, browser }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const mira = await signUp(browser, 'sub.mira@example.com', 'Mira Subtask');
  const omar = await signUp(browser, 'sub.omar@example.com', 'Omar Orgadmin');

  // Mira adds a task with a subtask. A subtask due after the task is refused before saving.
  await mira.getByRole('button', { name: 'New Task' }).click();
  const form = mira.getByRole('dialog');
  await form.getByLabel('Task', { exact: true }).fill('Org launch plan');
  await form.getByLabel('Assigned to').selectOption({ label: 'Mira Subtask (me)' });
  await form.getByLabel('Needed by').fill(plusDays(10));
  await form.getByRole('button', { name: 'Add subtask' }).click();
  await form.getByLabel('Subtask 1', { exact: true }).fill('Write the launch copy');
  await form.getByLabel('Due date for subtask 1').fill(plusDays(12));
  await form.getByRole('button', { name: 'Save task' }).click();
  // The date picker itself stops at the task's due date, so the form isn't sent.
  expect(await form.getByLabel('Due date for subtask 1').evaluate((input) => input.validity.rangeOverflow)).toBe(true);
  await expect(form).toBeVisible();
  await form.getByLabel('Due date for subtask 1').fill(plusDays(5));
  await form.getByRole('button', { name: 'Save task' }).click();
  await expect(mira.getByRole('status')).toContainText('1 subtask added');
  const parentRow = mira.locator('.task-row', { has: mira.getByRole('button', { name: 'Org launch plan', exact: true }) });
  await expect(parentRow).toContainText('0/1 subtasks');
  await expect(mira.locator('.task-row.subtask-row', { hasText: 'Write the launch copy' })).toBeVisible();
  // The main task can't be marked done while the subtask is open.
  await expect(parentRow.getByLabel('Status for Org launch plan').locator('option[value="Done"]')).toBeDisabled();

  // A Super Admin makes Omar an Admin; he signs in again.
  await superAdmin(page);
  await page.getByRole('button', { name: 'Show menu' }).click();
  await page.getByRole('button', { name: 'Access & Logins' }).click();
  await page.getByLabel('Access for Omar Orgadmin').selectOption('coordinator');
  await expect(page.getByRole('status')).toContainText('Account updated');
  await page.keyboard.press('Escape');
  await signIn(omar, 'sub.omar@example.com', 'Omar Orgadmin password 2026!');

  // Omar's own view first, then the Organisation view: everyone's work, like a Super Admin.
  const views = omar.getByRole('group', { name: 'Whose work to show' });
  await expect(views.getByRole('button', { name: 'My View' })).toHaveAttribute('aria-pressed', 'true');
  await views.getByRole('button', { name: 'Organisation View' }).click();
  // Only the Super Admin and the office display get the fabrIQ & MTV block.
  await expect(omar.getByRole('heading', { name: /^Good (morning|afternoon|evening), / })).toBeVisible();
  await expect(omar.getByRole('heading', { name: 'Workspace Overview' })).toHaveCount(0);
  await expect(omar.getByRole('button', { name: 'Org launch plan', exact: true })).toBeVisible();
  // The tighter overview: overdue, due today and date changes beside task ageing; no weekly chart.
  await expect(omar.getByText('Due Date Changes').or(omar.getByText('Due Date Change'))).toBeVisible();
  await expect(omar.getByText('Weekly Task Completion')).toHaveCount(0);
  await expect(omar.getByText('Longest Outstanding Task')).toHaveCount(0);
  // Admins run tasks but don't delete them.
  await expect(omar.getByRole('button', { name: 'Edit Org launch plan' })).toBeVisible();
  await expect(omar.getByRole('button', { name: 'Delete Org launch plan' })).toHaveCount(0);
  // Grouping by department, next to People and Projects.
  await omar.getByRole('group', { name: 'Group tasks by' }).getByRole('button', { name: 'Departments' }).click();
  await expect(omar.locator('.workstream h3').first()).toBeVisible();

  // Mira's overview, from her name in the People view.
  await omar.getByRole('group', { name: 'Group tasks by' }).getByRole('button', { name: 'People' }).click();
  await omar.getByRole('button', { name: 'Open Mira Subtask’s overview' }).click();
  const overview = omar.getByRole('dialog');
  await expect(overview).toContainText('On-time Rate');
  await expect(overview).toContainText('Open Task Ageing');
  await expect(overview.getByRole('button', { name: 'Org launch plan', exact: true })).toBeVisible();
  await overview.getByRole('button', { name: 'Close', exact: true }).click();

  // The Admin's Access screen: roles only, no Super Admin, passwords, disabling or deleting.
  await omar.getByRole('button', { name: 'Show menu' }).click();
  await omar.getByRole('button', { name: 'Access & Logins' }).click();
  const access = omar.getByRole('dialog');
  await expect(access.getByLabel('Access for Mira Subtask')).toBeEnabled();
  await expect(access.getByRole('button', { name: 'Add person' })).toHaveCount(0);
  await expect(access.getByRole('button', { name: /^Reset password/ })).toHaveCount(0);
  await expect(access.getByRole('button', { name: /^Delete login/ })).toHaveCount(0);
  await expect(access.getByRole('button', { name: 'Disable' })).toHaveCount(0);
  await expect(access.getByLabel('Access for Mira Subtask').locator('option[value="admin"]')).toBeDisabled();
  await omar.keyboard.press('Escape');

  // Mira finishes the subtask: the main task is done by itself.
  await mira.reload();
  const subRow = mira.locator('.task-row.subtask-row', { hasText: 'Write the launch copy' });
  await subRow.getByLabel('Status for Write the launch copy').selectOption('Done');
  await mira.getByRole('group', { name: 'Task folders' }).getByRole('button', { name: /Completed/ }).click();
  await expect(mira.getByRole('button', { name: 'Org launch plan', exact: true })).toBeVisible();
  await expect(mira.locator('.task-row', { has: mira.getByRole('button', { name: 'Org launch plan', exact: true }) })).toContainText('1/1 subtasks');
  expect(errors).toEqual([]);
});
