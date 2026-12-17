import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createApp } from '../server/app.js';
import { bootstrapAdmin } from '../server/security.js';
import { openTestDatabase } from './helpers.js';

// Admins and Super Admins put anyone on a project with a lead role (e.g. Program Manager) and change
// anyone's role; a lead changes only their own; members can't assign. Yesterday's picks come with the tracker.
const config = { production: false, appOrigin: 'http://localhost:5173', timezone: 'Asia/Kolkata', trustProxy: 0, superAdminTasks: true };
const adminPassword = 'Assign suite admin 2026!';
let db, app, admin;

async function signIn(email, password) {
  const agent = request.agent(app);
  let session = await agent.post('/api/auth/login').send({ company: 'fabriq', email, password });
  assert.equal(session.status, 200, JSON.stringify(session.body));
  if (session.body.user.mustChangePassword) {
    session = await agent.post('/api/auth/password').set('Origin', config.appOrigin).set('X-CSRF-Token', session.body.csrfToken).send({ currentPassword: password, newPassword: `${password} changed` });
  }
  const csrf = session.body.csrfToken;
  return { send: (method, path, body = {}) => agent[method](path).set('Origin', config.appOrigin).set('X-CSRF-Token', csrf).send(body), get: (path) => agent.get(path) };
}

before(async () => {
  db = await openTestDatabase({ seedTasks: false });
  await bootstrapAdmin(db, { name: 'HR', email: 'hr@example.com', password: adminPassword });
  app = await createApp(db, config);
  admin = await signIn('hr@example.com', adminPassword);
});
after(async () => db?.close?.());

test('Admins assign project leads with a role, and roles can be changed', async () => {
  const asha = (await admin.send('post', '/api/owners', { name: 'Asha' })).body.item;
  const project = (await admin.send('post', '/api/projects', { name: 'Assign Website' })).body.project;
  const role = (await admin.send('post', '/api/lead-roles', { name: 'Program Manager' })).body.leadRoles.find((item) => item.name === 'Program Manager');

  let res = await admin.send('post', `/api/projects/${project.id}/leads`, { ownerId: asha.id, roleId: role.id });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  assert.equal(res.body.project.leads.find((lead) => lead.ownerId === asha.id).role, 'Program Manager');
  assert.ok(res.body.project.members.some((member) => member.ownerId === asha.id));
  assert.equal((await admin.send('post', `/api/projects/${project.id}/leads`, { ownerId: asha.id, roleId: role.id })).status, 409);

  res = await admin.send('patch', `/api/projects/${project.id}/leads/${asha.id}`, { roleId: 'manager' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.project.leads.find((lead) => lead.ownerId === asha.id).role, 'Manager');
  assert.equal((await admin.send('patch', `/api/projects/${project.id}/leads/${asha.id}`, { roleId: 'no-such-role' })).status, 400);

  // Removing an owner (the request the app sends) works.
  res = await admin.send('delete', `/api/projects/${project.id}/leads/${asha.id}`, {});
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.project.leads.length, 0);

  const tracker = (await admin.get('/api/tracker')).body;
  assert.ok(Array.isArray(tracker.yesterdayPicks));
});

test('members can’t assign leads or change someone else’s role', async () => {
  const raviOwner = (await admin.send('post', '/api/owners', { name: 'Ravi' })).body.item;
  const made = await admin.send('post', '/api/users', { name: 'Ravi', email: 'ravi.assign@example.com', role: 'assignee', ownerId: raviOwner.id, password: 'Ravi assign temporary 2026!' });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  const ravi = await signIn('ravi.assign@example.com', 'Ravi assign temporary 2026!');
  const project = (await admin.send('post', '/api/projects', { name: 'Assign Payroll' })).body.project;
  const owners = (await admin.get('/api/tracker')).body.owners;
  const other = owners.find((item) => item.name === 'Asha');
  assert.equal((await ravi.send('post', `/api/projects/${project.id}/leads`, { ownerId: other.id, roleId: 'owner' })).status, 403);
  await admin.send('post', `/api/projects/${project.id}/leads`, { ownerId: other.id, roleId: 'owner' });
  assert.equal((await ravi.send('patch', `/api/projects/${project.id}/leads/${other.id}`, { roleId: 'manager' })).status, 403);
});
