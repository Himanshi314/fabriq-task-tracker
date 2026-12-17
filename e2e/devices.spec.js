import { test, expect } from '@playwright/test';

async function signIn(page, email, password) {
  await page.goto('/');
  await page.getByRole('radio', { name: 'fabrIQ' }).check(); await page.getByLabel('Work email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign In', exact: true }).click();
}
async function write(page, method, endpoint, body = {}) {
  const { csrfToken } = await (await page.request.get('/api/auth/me')).json();
  return page.request.fetch(`/api${endpoint}`, { method, data: body, headers: { 'X-CSRF-Token': csrfToken } });
}
async function fits(page, selector = 'body') {
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
  for (const element of await page.locator(selector).all()) {
    if (!await element.isVisible()) continue;
    const dimensions = await element.evaluate((el) => {
      const box = el.getBoundingClientRect();
      return { overflow: el.scrollWidth - el.clientWidth, left: box.left, right: box.right, viewport: innerWidth,
        dialog: el.tagName === 'DIALOG', top: box.top, bottom: box.bottom, height: innerHeight };
    });
    expect(dimensions.overflow, `Horizontal overflow in ${selector}`).toBeLessThanOrEqual(1);
    expect(dimensions.left).toBeGreaterThanOrEqual(-1);
    expect(dimensions.right).toBeLessThanOrEqual(dimensions.viewport + 1);
    if (dimensions.dialog) {
      expect(dimensions.top).toBeGreaterThanOrEqual(-1);
      expect(dimensions.bottom).toBeLessThanOrEqual(dimensions.height + 1);
    }
  }
}
async function mobileInputs(page) {
  if (page.viewportSize().width > 800 && !await page.evaluate(() => matchMedia('(pointer: coarse)').matches)) return;
  for (const element of await page.locator('input, select, textarea').all()) {
    if (await element.isVisible()) expect(await element.evaluate((el) => parseFloat(getComputedStyle(el).fontSize)), 'Mobile input text prevents focus zoom').toBeGreaterThanOrEqual(16);
  }
}

test('sign-in, admin tasks, settings, password and viewer remain usable on this device', async ({ page }, testInfo) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Sign In', exact: true })).toBeVisible();
  await fits(page, '.login-card');
  await mobileInputs(page);
  await signIn(page, 'hr@example.com', 'Temporary test password 2026!');
  await expect(page.getByRole('heading', { name: 'Make it your password.' })).toBeVisible();
  await fits(page, '.password-card');
  await mobileInputs(page);
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await signIn(page, 'qa@example.com', 'QA admin password 2026!');
  await expect(page.getByRole('heading', { name: /^(Workspace Overview|Good (morning|afternoon|evening), )/ })).toBeVisible();
  const unique = testInfo.project.name.replaceAll('-', '_');
  const departmentName = `D_${unique}_`.padEnd(80, 'D');
  const ownerName = `O_${unique}_`.padEnd(80, 'O');
  const departmentResponse = await write(page, 'POST', '/departments', { name: departmentName });
  const ownerResponse = await write(page, 'POST', '/owners', { name: ownerName });
  expect(departmentResponse.status()).toBe(201); expect(ownerResponse.status()).toBe(201);
  const department = (await departmentResponse.json()).item;
  const owner = (await ownerResponse.json()).item;
  const title = `Task_${unique}_`.padEnd(200, 'T');
  const workstream = `Work_${unique}_`.padEnd(80, 'W');
  const created = await write(page, 'POST', '/tasks', {
    title, workstream, departmentId: department.id, ownerId: owner.id,
    status: 'In progress', priority: 'High', assigned: '2026-09-30', due: '2026-10-15', notes: `https://example.com/${'n'.repeat(600)}`,
  });
  expect(created.status()).toBe(201);
  await page.getByRole('button', { name: 'Refresh tasks' }).click();
  await expect(page.getByRole('button', { name: title, exact: true })).toBeVisible();
  await fits(page, '.topbar-inner, .workspace, .department-tab, .person-heading, .group-switch, .task-row');
  const row = page.locator('.task-row').filter({ has: page.getByRole('button', { name: title, exact: true }) });
  for (const control of await row.locator('button, select').all()) {
    const bounds = await control.boundingBox();
    expect(bounds.x).toBeGreaterThanOrEqual(0);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(page.viewportSize().width);
    if (await page.evaluate(() => matchMedia('(pointer: coarse)').matches)) {
      expect(bounds.height, 'Touch targets have enough height').toBeGreaterThanOrEqual(44);
      if (await control.evaluate((el) => el.classList.contains('icon-button'))) expect(bounds.width).toBeGreaterThanOrEqual(44);
    }
  }
  await page.screenshot({ path: testInfo.outputPath('admin.png') });
  await page.getByRole('button', { name: 'Add Task', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Task', { exact: true }).fill(`UI ${unique}`);
  await dialog.getByLabel('Project', { exact: true }).fill('Mobile simulation');
  await dialog.getByLabel('Start date').fill('2026-09-30');
  await dialog.getByLabel('Due date').fill('2026-10-15');
  await dialog.getByLabel('Notes / next step').fill('Usable in portrait and landscape.');
  const originalViewport = page.viewportSize();
  if (originalViewport.width <= 520) await page.setViewportSize({ ...originalViewport, height: 320 });
  await fits(page, '.modal'); await mobileInputs(page);
  await dialog.getByRole('button', { name: 'Save task', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await page.setViewportSize(originalViewport);
  await page.getByRole('button', { name: `Edit ${title}`, exact: true }).click();
  await expect(dialog.getByLabel('Task', { exact: true })).toHaveValue(title);
  await fits(page, '.modal'); await mobileInputs(page);
  await dialog.getByLabel('Status', { exact: true }).selectOption('Done');
  await dialog.getByRole('button', { name: 'Save task', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByLabel(`Status for ${title}`)).toHaveCount(0);
  await fits(page, '.folder-tabs');
  await page.getByRole('group', { name: 'Task folders' }).getByRole('button', { name: /^Completed/ }).click();
  await expect(page.getByLabel(`Status for ${title}`)).toHaveValue('Done');
  await page.getByRole('group', { name: 'Task folders' }).getByRole('button', { name: /^Active/ }).click();
  await page.getByRole('button', { name: 'Departments & People', exact: true }).click();
  await expect(dialog.getByLabel('New department')).toBeVisible();
  await fits(page, '.modal, .catalog-pill'); await mobileInputs(page);
  await dialog.getByRole('button', { name: 'Access', exact: true }).click();
  await expect(dialog.getByLabel('Access for QA Admin')).toBeVisible();
  await dialog.getByRole('button', { name: 'Add person', exact: true }).click();
  await dialog.getByLabel('Name', { exact: true }).fill(ownerName);
  await dialog.getByLabel('Email', { exact: true }).fill(`${'e'.repeat(60)}@example.com`);
  await fits(page, '.modal'); await mobileInputs(page);
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await dialog.getByRole('button', { name: 'Activity log', exact: true }).click();
  await expect(dialog.locator('.activity-entry').first()).toBeVisible();
  await dialog.locator('.activity-entry').first().locator('summary').click();
  await fits(page, '.modal');
  await page.getByRole('button', { name: 'Close dialog' }).click();
  await page.locator('.account-menu > summary').click();
  await fits(page, '.account-dropdown');
  await page.getByRole('button', { name: 'Change password', exact: true }).click();
  await dialog.getByLabel('Current password').fill('QA admin password 2026!');
  await dialog.getByLabel('New password', { exact: true }).fill('Mobile mismatch password 7!');
  await dialog.getByLabel('Confirm new password').fill('A different mobile password 7!');
  await dialog.getByRole('button', { name: 'Save password', exact: true }).click();
  await expect(dialog.getByRole('alert')).toContainText('do not match');
  await fits(page, '.modal'); await mobileInputs(page);
  await page.getByRole('button', { name: 'Close dialog' }).click();
  if (!await page.getByRole('button', { name: 'Sign out', exact: true }).isVisible()) await page.locator('.account-menu > summary').click();
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await signIn(page, 'qa.viewer@example.com', 'QA viewer password 2026!');
  await expect(page.getByRole('heading', { name: /^(Workspace Overview|Good (morning|afternoon|evening), )/ })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Add Task', exact: true })).toHaveCount(0);
  await page.getByRole('group', { name: 'Task folders' }).getByRole('button', { name: /^Completed/ }).click();
  await page.getByRole('button', { name: `View ${title}`, exact: true }).click();
  await expect(dialog.getByRole('heading', { name: title, exact: true })).toBeVisible();
  await fits(page, '.modal');
  await page.screenshot({ path: testInfo.outputPath('viewer-details.png') });
  await page.getByRole('button', { name: 'Close dialog' }).click();
  await fits(page, '.workspace');
  expect(errors).toEqual([]);
});
