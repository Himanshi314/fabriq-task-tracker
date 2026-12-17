import { test, expect, request as pwRequest } from '@playwright/test';
// Runs after handover.spec.js, which counts the tasks on this shared server.
const base = 'http://127.0.0.1:3004';
test.use({ baseURL: base });
// Everyone has an activity log of their own work, in plain words.
test('a member opens the activity log of their own tasks', async ({ browser }) => {
  const api = await pwRequest.newContext({ baseURL: base, extraHTTPHeaders: { Origin: base } });
  const signup = await (await api.post('/api/auth/signup', { data: { company: 'fabriq', email: 'meera@fabriq.example', password: 'Meera password 2026!!' } })).json();
  const h = { 'X-CSRF-Token': signup.csrfToken };
  const prof = await (await api.put('/api/profile', { headers: h, data: { name: 'Meera', company: 'fabriq', managerEmail: '', working: [], leading: [] } })).json();
  const d = (await (await api.get('/api/tracker')).json()).departments[0].id;
  const t = (await (await api.post('/api/tasks', { headers: h, data: { title: 'Vendor onboarding checklist', departmentId: d, workstream: '', status: 'Not started', priority: 'High', ownerId: prof.user.ownerId, assigned: '2026-12-01', due: '2026-12-30', notes: '' } })).json()).task;
  await api.patch(`/api/tasks/${t.id}`, { headers: h, data: { version: t.version, status: 'In progress' } });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto('/');
  await page.getByRole('radio', { name: 'fabrIQ' }).check();
  await page.getByLabel('Work Email').fill('meera@fabriq.example');
  await page.getByLabel('Password', { exact: true }).fill('Meera password 2026!!');
  await page.getByRole('button', { name: 'Sign In', exact: true }).click();
  await page.getByRole('heading', { name: /^Good (morning|afternoon|evening), / }).waitFor();
  await page.getByRole('button', { name: 'Show menu' }).click();
  await page.getByRole('button', { name: 'Activity Log' }).click();
  await expect(page.getByRole('dialog')).toContainText('Vendor onboarding checklist');
  await expect(page.getByRole('dialog')).not.toContainText('assignedById');
});
