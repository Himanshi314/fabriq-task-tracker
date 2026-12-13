import { test, expect } from '@playwright/test';

// The day the tracker is handed over: the Super Admin fills in their details and adds projects, then a new
// colleague signs up with their work email, fills in their profile and adds a task, which the Super Admin sees.
// The Super Admin is the company-wide view: it never creates or assigns tasks.
test.use({ baseURL: 'http://127.0.0.1:3004' });
test('Super Admin sets up, a new colleague signs up and starts working', async ({ page, browser }) => {
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await page.goto('/');
  await page.getByRole('radio', { name: 'fabrIQ' }).check();
  await page.getByLabel('Work email').fill('qa@example.com');
  await page.getByLabel('Password', { exact: true }).fill('QA admin password 2026!');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: /^Hello, / })).toBeVisible();

  await expect(page.getByRole('button', { name: /New task|Add task/ })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: /Your asks/ })).toHaveCount(0);

  // 1. The Super Admin's own details: name and phone only.
  await page.locator('.sidebar').getByRole('button', { name: 'My details' }).click();
  const profile = page.getByRole('dialog');
  await profile.getByLabel('Full name').fill('Handover Admin');
  await profile.getByLabel('Phone number').fill('+91 90000 00001');
  await expect(profile.getByLabel('Your manager’s email')).toHaveCount(0);
  await profile.getByRole('button', { name: /^Save/ }).click();
  await expect(profile).toBeHidden();

  // 2. Projects: only the Super Admin adds them.
  await page.locator('.sidebar').getByRole('button', { name: /Projects/ }).click();
  await page.getByLabel('New project name').fill('Handover Project');
  await page.getByRole('button', { name: /^Add/ }).click();
  await expect(page.getByText('Handover Project', { exact: true }).first()).toBeVisible();

  // 3. A colleague who has never used it signs up.
  const context = await browser.newContext();
  const colleague = await context.newPage();
  colleague.on('pageerror', (error) => pageErrors.push(error.message));
  await colleague.goto('/');
  await colleague.getByRole('button', { name: 'Create an account' }).click();
  await colleague.getByRole('radio', { name: 'fabrIQ' }).check();
  await colleague.getByLabel('Work email').fill('nisha.handover@example.com');
  await colleague.getByLabel(/^Password/).fill('Nisha handover password 2026');
  await colleague.getByLabel('Confirm password').fill('Nisha handover password 2026');
  await colleague.getByRole('button', { name: 'Create account' }).click();

  // 4. Their profile: details, manager, projects.
  await expect(colleague.getByRole('heading', { name: 'Tell us about you.' })).toBeVisible();
  await colleague.getByLabel('Full name').fill('Nisha Handover');
  await colleague.getByLabel('Phone number').fill('+91 90000 00002');
  await colleague.getByLabel('Your manager’s email').fill('qa@example.com');
  await colleague.getByLabel('I work on Handover Project').check();
  await colleague.getByRole('button', { name: /^Save/ }).click();
  await expect(colleague.getByRole('heading', { name: 'Hello, Nisha!' })).toBeVisible();
  await expect(colleague.getByRole('region', { name: 'Task aging' })).toBeVisible();

  // 5. Their first task, in their project.
  await colleague.getByRole('button', { name: 'New task' }).first().click();
  const editor = colleague.getByRole('dialog');
  await editor.getByLabel('Task', { exact: true }).fill('Handover first task');
  await editor.getByLabel('Project').selectOption('Handover Project');
  await editor.getByLabel('Assigned to').selectOption({ label: 'Nisha Handover (me)' });
  await editor.getByRole('button', { name: /^(Save|Add)/ }).click();
  await expect(editor).toBeHidden();
  await expect(colleague.getByRole('button', { name: 'Handover first task', exact: true })).toBeVisible();

  // 6. The Super Admin sees the new person and their work.
  await page.reload();
  await page.locator('.sidebar').getByRole('button', { name: /People directory/ }).click();
  const card = page.locator('.person-card').filter({ hasText: 'nisha.handover@example.com' });
  await expect(card).toContainText('Nisha Handover');
  await expect(card).toContainText('Handover Project');
  await expect(card).toContainText('0 of 1 tasks done');
  await page.locator('.sidebar').getByRole('button', { name: 'Dashboard' }).click();
  await expect(page.getByRole('button', { name: 'Handover first task', exact: true })).toBeVisible();
  expect(pageErrors).toEqual([]);
  await context.close();
});
