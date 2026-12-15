import { test, expect, request as pwRequest } from '@playwright/test';
const base = 'http://127.0.0.1:3004';
test.use({ baseURL: base });
// The office screen: the whole board, read-only, nothing to click.
test('the office display shows the board and nothing to change', async ({ browser }) => {
  const api = await pwRequest.newContext({ baseURL: base, extraHTTPHeaders: { Origin: base } });
  const s = await (await api.post('/api/auth/login', { data: { company: 'joint', email: 'qa@example.com', password: 'QA admin password 2026!' } })).json();
  const made = await api.post('/api/users', { headers: { 'X-CSRF-Token': s.csrfToken }, data: { name: 'Office Screen', email: 'screen@example.com', role: 'display', password: 'Office screen 2026!' } });
  expect(made.status()).toBe(201);
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  await page.goto('/');
  await page.getByRole('button', { name: 'Super Admin Sign In' }).click();
  await page.getByLabel('Work Email').fill('screen@example.com');
  await page.getByLabel('Password', { exact: true }).fill('Office screen 2026!');
  await page.getByRole('button', { name: 'Sign In', exact: true }).click();
  await page.getByLabel('Temporary password').fill('Office screen 2026!');
  await page.getByLabel('New password', { exact: true }).fill('Office screen 2027!');
  await page.getByLabel('Confirm new password').fill('Office screen 2027!');
  await page.getByRole('button', { name: 'Save password' }).click();
  await page.getByRole('heading', { name: 'Workspace Overview' }).waitFor(); await page.waitForTimeout(800);
  await expect(page.getByRole('button', { name: 'Add Task' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Excel CSV' })).toHaveCount(0);
  await expect(page.locator('.task-section')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Log Out' })).toBeVisible();
  // The activity log opens read-only, with no workspace settings.
  await page.getByRole('button', { name: 'Activity Log' }).click();
  await expect(page.getByRole('dialog', { name: 'Activity Log' })).toBeVisible();
  await expect(page.getByRole('dialog').getByRole('button', { name: /Access|Departments/ })).toHaveCount(0);
});
