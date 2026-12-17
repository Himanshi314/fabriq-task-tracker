import { test, expect } from '@playwright/test';

// A stray click outside a task popup doesn't lose what was typed, and an unsaved new task comes back.
test.use({ baseURL: 'http://127.0.0.1:3004' });
const shots = process.env.SHOTS;

test('a half-typed task survives a click outside and a refresh', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Super Admin Sign In' }).click();
  await page.getByLabel('Work email').fill('qa@example.com');
  await page.getByLabel('Password', { exact: true }).fill('QA admin password 2026!');
  await page.getByRole('button', { name: 'Sign In', exact: true }).click();
  await expect(page.getByRole('heading', { name: /^(Workspace Overview|Good (morning|afternoon|evening), )/ })).toBeVisible();

  await page.getByRole('button', { name: 'Add Task', exact: true }).click();
  const editor = page.getByRole('dialog');
  await editor.getByLabel('Task', { exact: true }).fill('Kiriti draft task');
  await editor.getByLabel('Notes / next step').fill('Half written note');
  // Click outside: the popup stays, with a hint.
  await page.mouse.click(5, 5);
  await expect(editor).toBeVisible();
  await expect(editor.getByRole('status')).toContainText('your changes are safe');
  if (shots) await editor.screenshot({ path: `${shots}-nudge.png` });
  // Escape asks first; saying no keeps it open.
  page.once('dialog', (dialog) => dialog.dismiss());
  await page.keyboard.press('Escape');
  await expect(editor).toBeVisible();

  // Even a refresh keeps the draft, and it comes back in the next New task.
  await page.reload();
  await page.getByRole('button', { name: 'Add Task', exact: true }).click();
  await expect(editor.getByLabel('Task', { exact: true })).toHaveValue('Kiriti draft task');
  await expect(editor.getByLabel('Notes / next step')).toHaveValue('Half written note');
  await expect(editor.getByRole('status')).toContainText('We kept the task');
  if (shots) await editor.screenshot({ path: `${shots}-restored.png` });
  await editor.getByRole('button', { name: /^(Save|Send)/ }).click();
  await expect(editor).toBeHidden();

  // Saved: the next New task starts empty.
  await page.getByRole('button', { name: 'Add Task', exact: true }).click();
  await expect(editor.getByLabel('Task', { exact: true })).toHaveValue('');
  // An empty popup still closes with a click outside.
  await page.mouse.click(5, 5);
  await expect(editor).toBeHidden();
  // Cancel throws a draft away.
  await page.getByRole('button', { name: 'Add Task', exact: true }).click();
  await editor.getByLabel('Task', { exact: true }).fill('Throw away');
  await editor.getByRole('button', { name: 'Cancel', exact: true }).click();
  await page.getByRole('button', { name: 'Add Task', exact: true }).click();
  await expect(editor.getByLabel('Task', { exact: true })).toHaveValue('');
});
