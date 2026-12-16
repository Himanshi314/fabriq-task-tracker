import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createApp } from '../server/app.js';
import { bootstrapAdmin } from '../server/security.js';
import { openTestDatabase } from './helpers.js';

const config = { production: false, appOrigin: 'http://localhost:5173', timezone: 'Asia/Kolkata', trustProxy: 0 };
let db, app, admin;
const sender = (agent, csrf) => (method, path, body = {}) => agent[method](path).set('Origin', config.appOrigin).set('X-CSRF-Token', csrf).send(body);
async function signUp(email, name, extra = {}) {
  const agent = request.agent(app);
  const session = await agent.post('/api/auth/signup').send({ company: 'fabriq', email, password: `${name} password 2026!` });
  assert.equal(session.status, 201, JSON.stringify(session.body));
  const send = sender(agent, session.body.csrfToken);
  const profile = await send('put', '/api/profile', { name, company: 'fabriq', managerEmail: '', working: [], leading: [], ...extra });
  assert.equal(profile.status, 200, JSON.stringify(profile.body));
  return { agent, send, ownerId: profile.body.user.ownerId, userId: profile.body.user.id };
}

describe('Lead roles and deleting a login', () => {
  let project, departmentId;
  before(async () => {
    db = await openTestDatabase({ seedTasks: false });
    await bootstrapAdmin(db, { name: 'Super Admin', email: 'boss@example.com', password: 'Super admin rule 2026!' });
    app = await createApp(db, config);
    const agent = request.agent(app);
    let session = await agent.post('/api/auth/login').send({ company: 'joint', email: 'boss@example.com', password: 'Super admin rule 2026!' });
    session = await agent.post('/api/auth/password').set('Origin', config.appOrigin).set('X-CSRF-Token', session.body.csrfToken).send({ currentPassword: 'Super admin rule 2026!', newPassword: 'Super admin rule 2026! new' });
    admin = { agent, send: sender(agent, session.body.csrfToken) };
    project = (await admin.send('post', '/api/projects', { name: 'Portal' })).body.project;
    departmentId = (await admin.agent.get('/api/tracker')).body.departments[0].id;
  });
  after(async () => db.close());

  test('people pick Owner, Manager or Technical Lead, and Super Admins add more roles', async () => {
    const tracker = (await admin.agent.get('/api/tracker')).body;
    assert.deepEqual(tracker.leadRoles.map((r) => r.name), ['Owner', 'Manager', 'Technical Lead']);
    const lead = await signUp('lead@example.com', 'Lina Lead', { leading: [project.id], leadRoles: { [project.id]: 'technical-lead' } });
    let seen = (await admin.agent.get('/api/tracker')).body.projects.find((p) => p.id === project.id);
    assert.deepEqual(seen.leads.map((l) => [l.name, l.role]), [['Lina Lead', 'Technical Lead']]);
    // Every lead role runs the project's tasks.
    const task = await lead.send('post', '/api/tasks', { title: 'Lead task', departmentId, workstream: project.name, status: 'Not started', priority: 'Medium', ownerId: lead.ownerId, assigned: '', due: '', notes: '' });
    assert.equal(task.status, 201, JSON.stringify(task.body));
    // A Super Admin adds a new role; a member can't.
    assert.equal((await lead.send('post', '/api/lead-roles', { name: 'Sponsor' })).status, 403);
    const added = await admin.send('post', '/api/lead-roles', { name: 'Sponsor' });
    assert.equal(added.status, 201);
    const sponsor = added.body.item.id;
    const changed = await lead.send('put', '/api/profile', { name: 'Lina Lead', company: 'fabriq', managerEmail: '', working: [], leading: [project.id], leadRoles: { [project.id]: sponsor } });
    assert.equal(changed.status, 200);
    assert.equal(changed.body.leadRoles[project.id], sponsor);
    seen = (await admin.agent.get('/api/tracker')).body.projects.find((p) => p.id === project.id);
    assert.equal(seen.leads[0].role, 'Sponsor');
    // A role in use can't be deleted; an unused one can.
    assert.equal((await admin.send('delete', `/api/lead-roles/${sponsor}`)).status, 409);
    assert.equal((await admin.send('delete', '/api/lead-roles/manager')).status, 200);
    const people = (await admin.agent.get('/api/people')).body.people.find((p) => p.email === 'lead@example.com');
    assert.deepEqual(people.leadRoles, [{ project: 'Portal', role: 'Sponsor' }]);
  });

  test('a Super Admin deletes a login for good, moving its tasks to another person', async () => {
    const twin = await signUp('twin.fabriq@example.com', 'Himi Twin', { working: [project.id] });
    const keep = await signUp('twin.mtv@example.com', 'Himi Keep');
    const draft = { title: 'Twin task', departmentId, workstream: '', status: 'Not started', priority: 'Medium', ownerId: twin.ownerId, assigned: '', due: '', notes: '' };
    const made = await twin.send('post', '/api/tasks', draft);
    assert.equal(made.status, 201, JSON.stringify(made.body));
    // The email must be typed to confirm, and tasks need somewhere to go.
    assert.equal((await admin.send('delete', `/api/users/${twin.userId}`, { confirmEmail: 'wrong@example.com' })).status, 400);
    assert.equal((await admin.send('delete', `/api/users/${twin.userId}`, { confirmEmail: 'twin.fabriq@example.com' })).status, 409);
    // Only Super Admins delete logins.
    assert.equal((await keep.send('delete', `/api/users/${twin.userId}`, { confirmEmail: 'twin.fabriq@example.com', moveTo: keep.ownerId })).status, 403);
    const gone = await admin.send('delete', `/api/users/${twin.userId}`, { confirmEmail: 'twin.fabriq@example.com', moveTo: keep.ownerId });
    assert.equal(gone.status, 200, JSON.stringify(gone.body));
    const tracker = (await admin.agent.get('/api/tracker')).body;
    assert.equal(tracker.tasks.find((t) => t.id === made.body.task.id).ownerId, keep.ownerId);
    assert.ok(!tracker.owners.some((o) => o.id === twin.ownerId));
    assert.ok(tracker.projects.find((p) => p.id === project.id).members.some((m) => m.ownerId === keep.ownerId));
    assert.ok(!(await admin.agent.get('/api/people')).body.people.some((p) => p.email === 'twin.fabriq@example.com'));
    assert.ok(!(await admin.agent.get('/api/users')).body.users.some((u) => u.email === 'twin.fabriq@example.com'));
    // Its sign-ins end, and the email can't sign in any more.
    assert.equal((await twin.agent.get('/api/auth/me')).status, 401);
    assert.equal((await request(app).post('/api/auth/login').send({ company: 'fabriq', email: 'twin.fabriq@example.com', password: 'Himi Twin password 2026!' })).status, 401);
    // Super Admins can't delete themselves.
    const me = (await admin.agent.get('/api/auth/me')).body.user;
    assert.equal((await admin.send('delete', `/api/users/${me.id}`, { confirmEmail: 'boss@example.com' })).status, 400);
  });
});
