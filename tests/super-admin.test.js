import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createApp } from '../server/app.js';
import { bootstrapAdmin } from '../server/security.js';
import { openTestDatabase } from './helpers.js';

// The Super Admin is the company-wide view shown on a shared screen: it sees everything and adds projects,
// but people give each other tasks from their own accounts.
const config = { production: false, appOrigin: 'http://localhost:5173', timezone: 'Asia/Kolkata', trustProxy: 0 };
let db, app;
async function signUp(email, name, extra = {}) {
  const agent = request.agent(app);
  const session = await agent.post('/api/auth/signup').send({ company: 'fabriq', email, password: `${name} password 2026!` });
  assert.equal(session.status, 201, JSON.stringify(session.body));
  const send = (method, path, body = {}) => agent[method](path).set('Origin', config.appOrigin).set('X-CSRF-Token', session.body.csrfToken).send(body);
  const profile = await send('put', '/api/profile', { name, phone: '+91 90000 00000', company: 'fabriq', managerEmail: '', working: [], leading: [], ...extra });
  assert.equal(profile.status, 200, JSON.stringify(profile.body));
  return { agent, send, ownerId: profile.body.user.ownerId };
}

describe('Super Admin is a view, not an assigner', () => {
  let admin, manager, member, departmentId;
  before(async () => {
    db = await openTestDatabase({ seedTasks: false });
    await bootstrapAdmin(db, { name: 'Super Admin', email: 'boss@example.com', password: 'Super admin rule 2026!' });
    app = await createApp(db, config);
    const agent = request.agent(app);
    let session = await agent.post('/api/auth/login').send({ company: 'fabriq', email: 'boss@example.com', password: 'Super admin rule 2026!' });
    session = await agent.post('/api/auth/password').set('Origin', config.appOrigin).set('X-CSRF-Token', session.body.csrfToken).send({ currentPassword: 'Super admin rule 2026!', newPassword: 'Super admin rule 2026! new' });
    admin = { agent, send: (method, path, body = {}) => agent[method](path).set('Origin', config.appOrigin).set('X-CSRF-Token', session.body.csrfToken).send(body) };
    manager = await signUp('manager@example.com', 'Meena Manager');
    member = await signUp('member@example.com', 'Ravi Member', { managerEmail: 'manager@example.com' });
    departmentId = (await admin.agent.get('/api/tracker')).body.departments[0].id;
  });
  after(async () => db.close());

  test('the Super Admin can’t create or assign tasks, but still adds projects and sees everything', async () => {
    const draft = { title: 'From the big screen', departmentId, workstream: '', status: 'Not started', priority: 'Medium', ownerId: member.ownerId, assigned: '', due: '', notes: '' };
    const refused = await admin.send('post', '/api/tasks', draft);
    assert.equal(refused.status, 403);
    assert.match(refused.body.error, /company-wide view/);
    assert.equal((await admin.send('post', '/api/projects', { name: 'Arka' })).status, 201);

    // A manager gives their team member a task; the Super Admin sees it but can't hand it to someone else.
    const ask = await manager.send('post', '/api/tasks', { ...draft, title: 'Manager to member' });
    assert.equal(ask.status, 201, JSON.stringify(ask.body));
    const seen = (await admin.agent.get('/api/tracker')).body;
    assert.equal(seen.superAdminTasks, false);
    const task = seen.tasks.find((item) => item.title === 'Manager to member');
    assert.equal(task.assignedBy, 'Meena Manager');
    assert.equal((await admin.send('patch', `/api/tasks/${task.id}`, { version: task.version, ownerId: manager.ownerId })).status, 403);
    assert.equal((await admin.send('patch', `/api/tasks/${task.id}`, { version: task.version, partners: [manager.ownerId] })).status, 403);
    // Other upkeep (archiving, parking) still works.
    assert.equal((await admin.send('post', `/api/tasks/${task.id}/park`, { version: task.version })).status, 200);
  });

  test('the Super Admin’s details are just a name, so nobody can give them tasks', async () => {
    const saved = await admin.send('put', '/api/profile', { name: 'Company Dashboard', phone: '+91 90000 00009', company: 'fabriq', managerEmail: '', working: [], leading: [] });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    assert.equal(saved.body.user.name, 'Company Dashboard');
    assert.equal(saved.body.user.ownerId, '');
    const owners = (await member.agent.get('/api/tracker')).body.owners.map((item) => item.name);
    assert.ok(!owners.includes('Company Dashboard'));
  });

  test('only the Super Admin can sign in without choosing a company', async () => {
    const neutral = (email, password) => request(app).post('/api/auth/login').send({ company: 'joint', email, password });
    assert.equal((await neutral('boss@example.com', 'Super admin rule 2026! new')).status, 200);
    const refused = await neutral('member@example.com', 'Ravi Member password 2026!');
    assert.equal(refused.status, 400);
    assert.match(refused.body.error, /only for the Super Admin/);
    assert.equal((await neutral('boss@example.com', 'wrong password')).status, 401);
  });
});
