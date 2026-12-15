import { test, expect } from '@playwright/test';

test('admin and viewer workflow works across browsers, mobile and downloads', async ({ page, browser }) => {
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await page.goto('/');
  await page.getByRole('radio', { name: 'fabrIQ' }).check(); await page.getByLabel('Work email').fill('hr@example.com');
  await page.getByLabel('Password', { exact: true }).fill('Temporary test password 2026!');
  await page.getByRole('button', { name: 'Sign In', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Make it your password.' })).toBeVisible();
  await page.getByLabel('Temporary password').fill('Temporary test password 2026!');
  await page.getByLabel('New password', { exact: true }).fill('Permanent admin password 2026!');
  await page.getByLabel('Confirm new password').fill('Permanent admin password 2026!');
  await page.getByRole('button', { name: 'Save password' }).click();
  await expect(page.getByRole('heading', { name: /^(Workspace Overview|Welcome back, )/ })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Attendance management', exact: true })).toBeVisible();
  await page.screenshot({ path: 'test-results/desktop-preview.png', fullPage: true });

  await page.getByRole('navigation', { name: 'Filter by department' }).getByRole('button', { name: /^HR\s/ }).click();
  await expect(page.getByRole('button', { name: 'Attendance management', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Parking slots', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: /^All Departments/ }).click();
  await page.getByRole('button', { name: 'Add Task', exact: true }).click();
  const editor = page.getByRole('dialog');
  await editor.getByLabel('Task', { exact: true }).fill('Onboard the new office vendor');
  await editor.getByLabel('Department', { exact: true }).selectOption({ label: 'HR' });
  await editor.getByLabel('Project', { exact: true }).fill('Vendor onboarding');
  await editor.getByLabel('Assigned to', { exact: true }).selectOption({ label: 'Shashi' });
  await editor.getByLabel('Start date').fill('2026-09-30');
  await editor.getByLabel('Due date').fill('2026-10-05');
  await editor.getByLabel('Notes / next step').fill('Waiting for vendor proposal');
  await editor.getByRole('button', { name: 'Save task' }).click();
  await expect(editor).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Onboard the new office vendor', exact: true })).toBeVisible();
  await page.getByLabel('Status for Onboard the new office vendor').selectOption('In progress');
  await expect(page.getByLabel('Status for Onboard the new office vendor')).toHaveValue('In progress');

  await page.getByRole('button', { name: 'Manage access' }).click();
  const settings = page.getByRole('dialog');
  await settings.getByRole('button', { name: 'Add person' }).click();
  await settings.getByLabel('Name', { exact: true }).fill('Vidhan');
  await settings.getByLabel('Email', { exact: true }).fill('viewer@example.com');
  // Viewers see only their own person's tasks, so this one is Shashi.
  await settings.getByLabel('This is', { exact: true }).selectOption({ label: 'Shashi' });
  await settings.getByLabel('Temporary password', { exact: true }).fill('Temporary viewer password 2026!');
  await settings.getByRole('button', { name: 'Create account' }).click();
  await expect(settings.getByText('Temporary login', { exact: true })).toBeVisible();
  await settings.getByRole('button', { name: 'Close dialog' }).click();

  const viewerContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const viewer = await viewerContext.newPage();
  viewer.on('pageerror', (error) => pageErrors.push(error.message));
  await viewer.goto('http://127.0.0.1:3002');
  await viewer.getByRole('radio', { name: 'fabrIQ' }).check(); await viewer.getByLabel('Work email').fill('viewer@example.com');
  await viewer.getByLabel('Password', { exact: true }).fill('Temporary viewer password 2026!');
  await viewer.getByRole('button', { name: 'Sign In', exact: true }).click();
  await viewer.getByLabel('Temporary password').fill('Temporary viewer password 2026!');
  await viewer.getByLabel('New password', { exact: true }).fill('Permanent viewer password 2026!');
  await viewer.getByLabel('Confirm new password').fill('Permanent viewer password 2026!');
  await viewer.getByRole('button', { name: 'Save password' }).click();
  await expect(viewer.getByRole('heading', { name: /^(Workspace Overview|Welcome back, )/ })).toBeVisible();
  // Linked to a person, a viewer can give someone a task like anyone else, but has none of HR's tools.
  await expect(viewer.getByRole('button', { name: 'Add Task', exact: true })).toBeVisible();
  await expect(viewer.getByRole('button', { name: 'Manage access' })).toHaveCount(0);
  await expect(viewer.getByLabel('Status for Onboard the new office vendor')).toHaveCount(0);
  await expect(viewer.getByRole('button', { name: 'Onboard the new office vendor', exact: true })).toBeVisible();
  await viewer.screenshot({ path: 'test-results/mobile-preview.png', fullPage: true });
  const horizontalOverflow = await viewer.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  expect(horizontalOverflow).toBe(false);
  await viewer.getByRole('button', { name: 'View Onboard the new office vendor', exact: true }).click();
  await expect(viewer.getByRole('dialog').getByText('Waiting for vendor proposal', { exact: true })).toBeVisible();
  await viewer.getByRole('button', { name: 'Close dialog' }).click();
  // Reports hold every task, so only HR downloads them.
  for (const name of ['Excel CSV', 'Download report']) await expect(viewer.getByRole('button', { name, exact: true })).toHaveCount(0);
  expect((await viewer.request.get('/api/reports/csv')).status()).toBe(403);
  const csvDownload = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Excel CSV', exact: true }).click();
  expect((await csvDownload).suggestedFilename()).toMatch(/\.csv$/);
  const pdfDownload = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download report', exact: true }).click();
  expect((await pdfDownload).suggestedFilename()).toMatch(/\.pdf$/);

  await page.getByRole('button', { name: 'Edit Onboard the new office vendor', exact: true }).click();
  await page.getByRole('dialog').getByLabel('Notes / next step').fill('Vendor proposal approved');
  await page.getByRole('dialog').getByRole('button', { name: 'Save task' }).click();
  await viewer.getByRole('button', { name: 'Refresh tasks' }).click();
  await viewer.getByRole('button', { name: 'View Onboard the new office vendor', exact: true }).click();
  await expect(viewer.getByRole('dialog').getByText('Vendor proposal approved', { exact: true })).toBeVisible();
  await viewer.getByRole('button', { name: 'Close dialog' }).click();

  await page.getByRole('button', { name: 'Departments & People', exact: true }).click();
  await page.getByLabel('New department').fill('Finance');
  await page.getByRole('dialog').getByRole('button', { name: 'Add', exact: true }).first().click();
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Remove Finance', exact: true })).toBeVisible();
  await page.getByLabel('New person').fill('Ravi');
  await page.getByRole('dialog').getByRole('button', { name: 'Add', exact: true }).last().click();
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Remove Ravi', exact: true })).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: 'Activity log', exact: true }).click();
  await expect(page.getByText('A record of the work', { exact: true })).toBeVisible();
  await expect(page.getByRole('dialog').getByText('Onboard the new office vendor', { exact: true }).first()).toBeVisible();
  await page.getByRole('button', { name: 'Close dialog' }).click();
  await page.getByRole('button', { name: 'Delete Onboard the new office vendor', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete task', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Onboard the new office vendor', exact: true })).toHaveCount(0);
  await viewerContext.close();
  expect(pageErrors).toEqual([]);
});
