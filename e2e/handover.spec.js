import { test, expect } from '@playwright/test';

// The day the tracker is handed over: the Super Admin fills in their details and adds projects, then a new
// colleague signs up with their work email, fills in their profile and adds a task, which the Super Admin sees.
// The Super Admin is the company-wide view: it never creates or assigns tasks.
test.use({ baseURL: 'http://127.0.0.1:3004' });
test('Super Admin sets up, a new colleague signs up and starts working', async ({ page, browser }) => {
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  // The Super Admin shows both companies, so it signs in without picking one.
  await page.goto('/');
  await page.getByRole('button', { name: 'Super Admin Sign In' }).click();
  await expect(page.getByRole('radio', { name: 'fabrIQ' })).toHaveCount(0);
  await page.getByLabel('Work email').fill('qa@example.com');
  await page.getByLabel('Password', { exact: true }).fill('QA admin password 2026!');
  await page.getByRole('button', { name: 'Sign In', exact: true }).click();
  await expect(page.getByRole('heading', { name: /^(Workspace Overview|Good (morning|afternoon|evening), )/ })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-company', 'joint');
  // Its sidebar starts hidden for the shared screen; pages are tabs, and the menu can be shown again.
  await expect(page.locator('.sidebar')).toBeHidden();
  const tabs = page.getByRole('navigation', { name: 'Pages' });

  // Super Admins have full control, so they give tasks too.
  await expect(page.getByRole('button', { name: 'Add Task', exact: true })).toBeVisible();

  // 1. The Super Admin's own details.
  await page.getByRole('button', { name: 'Show menu' }).click();
  await page.locator('.sidebar').getByRole('button', { name: 'My details' }).click();
  const profile = page.getByRole('dialog');
  await profile.getByLabel('Full name').fill('Handover Admin');
  await expect(profile.getByLabel('Phone number')).toHaveCount(0);
  await profile.getByRole('button', { name: /^Save/ }).click();
  await expect(profile).toBeHidden();

  // 2. Projects: Super Admins (and Admins) add them.
  await page.getByRole('button', { name: 'Hide menu' }).click();
  await tabs.getByRole('button', { name: /Projects/ }).click();
  await page.getByLabel('New project name').fill('Handover Project');
  await page.getByRole('button', { name: 'Add Project' }).click();
  await expect(page.getByText('Handover Project', { exact: true }).first()).toBeVisible();
  // And departments, on the same page.
  await page.getByLabel('New department name').fill('Handover Dept');
  await page.getByRole('button', { name: 'Add Department' }).click();
  await expect(page.getByRole('region', { name: 'Departments' }).locator('.department-chips')).toContainText('Handover Dept');

  // 3. A colleague who has never used it signs up.
  const context = await browser.newContext();
  const colleague = await context.newPage();
  colleague.on('pageerror', (error) => pageErrors.push(error.message));
  await colleague.goto('/');
  await colleague.getByRole('button', { name: 'Create an account' }).click();
  await colleague.getByRole('radio', { name: 'fabrIQ' }).check();
  await colleague.getByLabel('Work email').fill('nisha.handover@example.com');
  // The checklist shows what's missing as they type: here only a special character.
  await colleague.getByLabel(/^Password/).fill('Nisha handover password 2026');
  await expect(colleague.locator('.password-rules li.ok')).toHaveCount(3);
  await expect(colleague.locator('.password-rules li:not(.ok)')).toContainText('special character');
  await colleague.getByLabel(/^Password/).fill('Nisha handover password 2026!');
  await expect(colleague.locator('.password-rules li.ok')).toHaveCount(4);
  await colleague.getByLabel('Confirm password').fill('Nisha handover password 2026!');
  await colleague.getByRole('button', { name: 'Create account' }).click();

  // 4. Their profile: details, manager, projects.
  await expect(colleague.getByRole('heading', { name: 'Tell us about you.' })).toBeVisible();
  await colleague.getByLabel('Full name').fill('Nisha Handover');
  await expect(colleague.getByLabel('Phone number')).toHaveCount(0);
  await colleague.getByLabel('Your manager’s email').fill('qa@example.com');
  await colleague.getByLabel('I work on Handover Project').check();
  await colleague.getByRole('button', { name: /^Save/ }).click();
  await expect(colleague.getByRole('heading', { name: /^Good (morning|afternoon|evening), Nisha\.$/ })).toBeVisible();
  await expect(colleague.getByRole('region', { name: 'Open Task Ageing' })).toBeVisible();

  // 5. Their first task, in their project.
  await colleague.getByRole('button', { name: 'New task' }).first().click();
  const editor = colleague.getByRole('dialog');
  await editor.getByLabel('Task', { exact: true }).fill('Handover first task');
  await editor.getByLabel('Project').selectOption('Handover Project');
  await editor.getByLabel('Assigned to').selectOption({ label: 'Nisha Handover (me)' });
  await editor.getByRole('button', { name: /^(Save|Send)/ }).click();
  await expect(editor).toBeHidden();
  await expect(colleague.getByRole('button', { name: 'Handover first task', exact: true })).toBeVisible();

  // 6. The Super Admin sees the new person and their work.
  await page.reload();
  await tabs.getByRole('button', { name: /People/ }).click();
  const card = page.locator('.person-card').filter({ hasText: 'nisha.handover@example.com' });
  await expect(card).toContainText('Nisha Handover');
  await expect(card).toContainText('Handover Project');
  await expect(card).toContainText('0 of 1 Tasks Completed');
  await tabs.getByRole('button', { name: 'Dashboard' }).click();
  await expect(page.getByRole('button', { name: 'Handover first task', exact: true })).toBeVisible();
  // The board shows each company's own numbers; picking a side filters to it and takes its colours.
  const board = page.getByRole('region', { name: 'fabrIQ and MEIL Tech Ventures' });
  await expect(board.getByRole('button', { name: 'Show fabrIQ only' })).toContainText('1Open Tasks');
  await board.getByRole('button', { name: 'Show MEIL Tech Ventures only' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-company', 'mtv');
  await expect(page.getByRole('button', { name: 'Handover first task', exact: true })).toHaveCount(0);
  await board.getByRole('button', { name: 'Show both companies' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-company', 'joint');
  await expect(page.getByRole('button', { name: 'Handover first task', exact: true })).toBeVisible();
  expect(pageErrors).toEqual([]);
  await context.close();

  // Only the Super Admin may use the company-neutral sign-in.
  const other = await browser.newPage();
  await other.goto('/');
  await other.getByRole('button', { name: 'Super Admin Sign In' }).click();
  await other.getByLabel('Work email').fill('nisha.handover@example.com');
  await other.getByLabel('Password', { exact: true }).fill('Nisha handover password 2026!');
  await other.getByRole('button', { name: 'Sign In', exact: true }).click();
  await expect(other.getByRole('alert')).toContainText('only for Super Admins');
  await other.close();
});
