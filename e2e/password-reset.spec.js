import { test, expect } from '@playwright/test';

// "Forgot password": the sign-in page sends a link by email; the link opens a page to set a new password.
test.use({ baseURL: 'http://127.0.0.1:3004' });
const shots = process.env.SHOTS;

test('a person resets their password from an emailed link', async ({ page, request }) => {
  // Their own account, so other tests' logins stay as they are.
  const made = await request.post('/api/auth/signup', { data: { company: 'fabriq', email: 'forgetful@example.com', password: 'Forgetful first 2026!' } });
  expect(made.status()).toBe(201);
  await page.context().clearCookies();
  await page.goto('/');
  await page.getByRole('button', { name: 'Get a reset link by email' }).click();
  await expect(page.getByRole('heading', { name: 'Forgot Password' })).toBeVisible();
  await page.getByLabel('Work Email').fill('forgetful@example.com');
  await page.getByRole('button', { name: 'Send Reset Link' }).click();
  await expect(page.getByRole('status')).toContainText('a reset link is on its way');
  if (shots) await page.screenshot({ path: `${shots}-sent.png` });

  const mail = await (await request.get('http://127.0.0.1:3005/')).json();
  expect(mail.to).toBe('forgetful@example.com');
  const link = mail.text.match(/http\S+#reset=[a-f0-9]{64}/)[0];
  await page.goto(link.replace('http://127.0.0.1:3004', ''));
  await expect(page.getByRole('heading', { name: 'Set a New Password' })).toBeVisible();
  if (shots) await page.screenshot({ path: `${shots}-new.png` });
  await page.getByLabel('New password', { exact: true }).fill('Viewer reset password 2026!');
  await page.getByLabel('Confirm new password').fill('Viewer reset password 2026!');
  await page.getByRole('button', { name: 'Save and Sign In' }).click();
  await expect(page.getByRole('heading', { name: 'Set a New Password' })).toHaveCount(0);
  await expect(page).not.toHaveURL(/#reset=/);
  // Signed in: a new account goes straight to filling its profile.
  await expect(page.getByRole('button', { name: 'Get a reset link by email' })).toHaveCount(0);

  // The same link doesn't work twice.
  await page.context().clearCookies();
  await page.goto(link.replace('http://127.0.0.1:3004', ''));
  await page.getByLabel('New password', { exact: true }).fill('Viewer again password 2026!');
  await page.getByLabel('Confirm new password').fill('Viewer again password 2026!');
  await page.getByRole('button', { name: 'Save and Sign In' }).click();
  await expect(page.getByRole('alert')).toContainText('expired or was already used');
});
