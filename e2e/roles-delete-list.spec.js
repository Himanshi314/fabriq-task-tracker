import { test, expect } from '@playwright/test';

// Lead roles (Owner, Manager, Technical Lead, and ones a Super Admin adds), deleting a login for good,
// and the People Directory's list view.
test.use({ baseURL: 'http://127.0.0.1:3004' });
const shots = process.env.SHOTS;

async function superAdmin(page) {
  await page.goto('/');
  await page.getByRole('button', { name: 'Super Admin Sign In' }).click();
  await page.getByLabel('Work email').fill('qa@example.com');
  await page.getByLabel('Password', { exact: true }).fill('QA admin password 2026!');
  await page.getByRole('button', { name: 'Sign In', exact: true }).click();
  await expect(page.getByRole('heading', { name: /^(Workspace Overview|Good (morning|afternoon|evening), )/ })).toBeVisible();
}
async function signUp(browser, email, name, profile = async () => {}) {
  const context = await browser.newContext({ baseURL: 'http://127.0.0.1:3004', viewport: { width: 1440, height: 1000 } });
  const page = await context.newPage();
  await page.goto('/');
  await page.getByRole('radio', { name: 'fabrIQ' }).check();
  await page.getByRole('button', { name: 'Create an Account' }).click();
  await page.getByLabel('Work email').fill(email);
  await page.getByLabel(/^Password/).fill(`${name} password 2026!`);
  await page.getByLabel('Confirm password').fill(`${name} password 2026!`);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByRole('heading', { name: 'Tell us about you.' })).toBeVisible();
  await page.getByLabel('Full name').fill(name);
  await profile(page);
  await page.getByRole('button', { name: /^Save/ }).click();
  await expect(page.getByRole('heading', { name: /^Good (morning|afternoon|evening), / })).toBeVisible();
  return page;
}

test('lead roles, deleting a login and the directory list', async ({ page, browser }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await superAdmin(page);
  const tabs = page.getByRole('navigation', { name: 'Pages' });

  // A Super Admin adds a project and a new lead role.
  await tabs.getByRole('button', { name: /Projects/ }).click();
  await page.getByLabel('New project name').fill('Roles Project');
  await page.getByRole('button', { name: 'Add Project' }).click();
  const roles = page.getByRole('region', { name: 'Lead Roles' });
  await expect(roles).toContainText('Owner');
  await expect(roles).toContainText('Manager');
  await expect(roles).toContainText('Technical Lead');
  await roles.getByLabel('New lead role').fill('Sponsor');
  await roles.getByRole('button', { name: 'Add Role' }).click();
  await expect(roles).toContainText('Sponsor');

  // A new colleague leads the project as Technical Lead from their profile.
  const lead = await signUp(browser, 'roles.lead@example.com', 'Rhea Lead', async (p) => {
    const pick = p.getByLabel('My lead role in Roles Project');
    await expect(pick.locator('option')).toHaveText(['—', 'Owner', 'Manager', 'Technical Lead', 'Sponsor']);
    await pick.selectOption({ label: 'Technical Lead' });
    await expect(p.getByLabel('I work on Roles Project')).toBeChecked();
  });
  await lead.getByRole('navigation', { name: 'Pages' }).getByRole('button', { name: /Projects/ }).click();
  const mine = lead.locator('.project-item', { hasText: 'Roles Project' });
  await expect(mine.locator('.lead-chip')).toContainText('You');
  await expect(mine.locator('.lead-chip')).toContainText('Technical Lead');
  await lead.close();

  // Someone else takes on the project from the Projects page as Manager.
  const other = await signUp(browser, 'roles.other@example.com', 'Omar Other');
  await other.getByRole('navigation', { name: 'Pages' }).getByRole('button', { name: /Projects/ }).click();
  const row = other.locator('.project-item', { hasText: 'Roles Project' });
  await row.getByLabel('My lead role in Roles Project').selectOption({ label: 'Manager' });
  await row.getByRole('button', { name: 'I Lead This' }).click();
  await expect(row.locator('.lead-chip', { hasText: 'You' })).toContainText('Manager');
  // Omar gives himself a task, then his login gets deleted.
  await other.getByRole('navigation', { name: 'Pages' }).getByRole('button', { name: 'Dashboard' }).click();
  await other.getByRole('button', { name: 'New task' }).first().click();
  const editor = other.getByRole('dialog');
  await editor.getByLabel('Task', { exact: true }).fill('Omar handover task');
  await editor.getByLabel('Assigned to').selectOption({ label: 'Omar Other (me)' });
  await editor.getByRole('button', { name: /^(Save|Send)/ }).click();
  await expect(editor).toBeHidden();
  await other.close();

  await page.reload();
  await tabs.getByRole('button', { name: /Projects/ }).click();
  const project = page.locator('.project-item', { hasText: 'Roles Project' });
  await expect(project).toContainText('Rhea Lead');
  await expect(project).toContainText('Technical Lead');
  await expect(project).toContainText('Omar Other');
  if (shots) await project.screenshot({ path: `${shots}-project.png` });
  if (shots) await roles.screenshot({ path: `${shots}-roles.png` });

  // The directory: cards stay, and the list shows everyone compactly.
  await tabs.getByRole('button', { name: 'People Directory' }).click();
  await page.getByRole('button', { name: 'List' }).click();
  const list = page.getByRole('table', { name: 'People list' });
  await expect(list.getByRole('row', { name: /Rhea Lead/ })).toBeVisible();
  await expect(list.getByRole('row', { name: /Omar Other/ })).toBeVisible();
  if (shots) await page.screenshot({ path: `${shots}-list.png`, fullPage: true });

  // Delete Omar's login: his task and project move to Rhea, and he's gone everywhere.
  await page.getByRole('button', { name: 'Show menu' }).click();
  await page.getByRole('button', { name: 'Access & Logins' }).click();
  const access = page.getByRole('dialog');
  await access.getByRole('button', { name: 'Delete login roles.other@example.com' }).click();
  const box = access.getByRole('form', { name: 'Delete roles.other@example.com' });
  await box.getByLabel('Move their tasks and projects to').selectOption({ label: 'Rhea Lead' });
  await box.getByLabel('Type the email to confirm').fill('roles.other@example.com');
  if (shots) await box.screenshot({ path: `${shots}-delete.png` });
  await box.getByRole('button', { name: 'Delete Login' }).click();
  await expect(box).toBeHidden();
  await expect(access).not.toContainText('roles.other@example.com');
  await access.getByRole('button', { name: /^Close/ }).click();

  await page.reload();
  await tabs.getByRole('button', { name: 'People Directory' }).click();
  await expect(page.getByRole('table', { name: 'People list' })).not.toContainText('Omar Other');
  await tabs.getByRole('button', { name: 'Dashboard' }).click();
  await expect(page.locator('.person-group', { hasText: 'Omar handover task' }).locator('h3 .person-open').first()).toHaveText('Rhea Lead');
  expect(errors).toEqual([]);
});
