import { test, expect } from '@playwright/test';

const origin = 'https://127.0.0.1:3003';
test.use({ baseURL: origin, ignoreHTTPSErrors: true });
async function signIn(page, viewer = false) {
  await page.goto('/');
  await page.getByRole('radio', { name: 'fabrIQ' }).check(); await page.getByLabel('Work email').fill(viewer ? 'qa.viewer@example.com' : 'qa@example.com');
  await page.getByLabel('Password', { exact: true }).fill(viewer ? 'QA viewer password 2026!' : 'QA admin password 2026!');
  await page.getByRole('button', { name: 'Sign In', exact: true }).click();
  await expect(page.getByRole('heading', { name: /^(Workspace Overview|Good (morning|afternoon|evening), )/ })).toBeVisible();
}

test('HTTPS admin sign-in, Secure sessions, task editing and exports work under production CSP', async ({ page, context }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error' && /content security|refused to/i.test(message.text())) errors.push(message.text()); });
  await signIn(page);
  const session = (await context.cookies(origin)).find((cookie) => cookie.name === 'fabriq_session');
  expect(session).toMatchObject({ secure: true, httpOnly: true, sameSite: 'Lax' });
  await expect(page.locator('link[rel="icon"]')).toHaveAttribute('href', '/favicon.png?v=white-512');
  expect((await page.request.get('/favicon.png?v=white-512')).headers()['content-type']).toContain('image/png');
  const tracker = await page.request.get('/api/tracker');
  expect(tracker.status()).toBe(200); expect(tracker.headers()['content-security-policy']).toContain("script-src 'self'");
  expect(tracker.headers()['strict-transport-security']).toContain('max-age=');
  await page.getByRole('button', { name: 'Add Task', exact: true }).click();
  await page.getByRole('dialog').getByLabel('Task', { exact: true }).fill('HTTPS production browser task');
  await page.getByRole('dialog').getByLabel('Project').fill('HTTPS production');
  await page.getByRole('dialog').getByLabel('Start date').fill('2026-01-05');
  await page.getByRole('dialog').getByLabel('Due date').fill('2099-01-09');
  await page.getByRole('dialog').getByLabel('Notes / next step').fill('Verified with HTTPS and production headers');
  await page.getByRole('dialog').getByRole('button', { name: 'Save task' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByLabel('Status for HTTPS production browser task').selectOption('Done');
  await expect(page.getByLabel('Status for HTTPS production browser task')).toHaveCount(0);
  await page.getByRole('group', { name: 'Task folders' }).getByRole('button', { name: /^Completed/ }).click();
  await expect(page.getByLabel('Status for HTTPS production browser task')).toHaveValue('Done');
  for (const name of ['Excel CSV', 'Download report']) {
    const pending = page.waitForEvent('download');
    await page.getByRole('button', { name, exact: true }).click();
    expect(await (await pending).failure()).toBeNull();
  }
  await page.reload();
  await page.getByRole('group', { name: 'Task folders' }).getByRole('button', { name: /^Completed/ }).click();
  await expect(page.getByLabel('Status for HTTPS production browser task')).toHaveValue('Done');
  expect(errors).toEqual([]);
});

test('HTTPS viewers stay read-only and production rejects writes from another origin', async ({ page }) => {
  await signIn(page, true);
  await expect(page.getByRole('button', { name: 'Add Task', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Manage access' })).toHaveCount(0);
  // Not linked to a person: no tasks of their own, nobody else's, and no reports.
  await expect(page.getByRole('button', { name: 'View Attendance management', exact: true })).toHaveCount(0);
  expect((await page.request.get('/api/reports/csv')).status()).toBe(403);
  const { csrfToken } = await (await page.request.get('/api/auth/me')).json();
  const forbidden = await page.request.post('/api/tasks', { headers: { Origin: origin, 'X-CSRF-Token': csrfToken }, data: {} });
  expect(forbidden.status()).toBe(403);
  const crossSite = await page.request.post('/api/auth/logout', { headers: { Origin: 'https://another.example.com', 'X-CSRF-Token': csrfToken }, data: {} });
  expect(crossSite.status()).toBe(403);
  expect((await page.request.get('/api/tracker')).status()).toBe(200);
  await page.locator('.account-menu > summary').click();
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
  expect((await page.request.get('/api/tracker')).status()).toBe(401);
});
