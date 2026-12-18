import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createApp } from '../server/app.js';
import { bootstrapAdmin } from '../server/security.js';
import { openTestDatabase } from './helpers.js';

// People choose the projects they lead; a lead is the admin for that project only.
// Written when HR admins created every task; the Super Admin rule itself is tested in tests/super-admin.test.js.
const config = { production: false, appOrigin: 'http://localhost:5173', timezone: 'Asia/Kolkata', trustProxy: 0, superAdminTasks: true };
const adminPassword = 'Projects suite admin 2026!';
let db, app;

async function signIn(email, password) {
  const agent = request.agent(app);
  let session = await agent.post('/api/auth/login').send({ company: 'fabriq', email, password });
  assert.equal(session.status, 200, JSON.stringify(session.body));
  if (session.body.user.mustChangePassword) {
    session = await agent.post('/api/auth/password').set('Origin', config.appOrigin).set('X-CSRF-Token', session.body.csrfToken).send({ currentPassword: password, newPassword: `${password} changed` });
  }
  const csrf = session.body.csrfToken;
  return { agent, send: (method, path, body = {}) => agent[method](path).set('Origin', config.appOrigin).set('X-CSRF-Token', csrf).send(body), tracker: async () => (await agent.get('/api/tracker')).body };
}

describe('project leads', () => {
  let admin, asha, ravi, loner, people, departmentId, website, other, websiteTask, otherTask;
  const newTask = (patch) => ({ title: 'Task', departmentId, workstream: 'Website', status: 'Not started', priority: 'Medium', ownerId: '', assigned: '', due: '', notes: '', ...patch });
  before(async () => {
    db = await openTestDatabase({ seedTasks: false });
    await bootstrapAdmin(db, { name: 'HR', email: 'hr@example.com', password: adminPassword });
    app = await createApp(db, config);
    admin = await signIn('hr@example.com', adminPassword);
    people = {};
    for (const name of ['Asha', 'Ravi']) people[name] = (await admin.send('post', '/api/owners', { name })).body.item;
    departmentId = (await admin.tracker()).departments[0].id;
    // HR starts projects just by naming them on a task; the same name in another case is the same project.
    websiteTask = (await admin.send('post', '/api/tasks', newTask({ title: 'Home page', ownerId: people.Ravi.id }))).body.task;
    otherTask = (await admin.send('post', '/api/tasks', newTask({ title: 'Payroll', workstream: 'Payroll' }))).body.task;
    const again = (await admin.send('post', '/api/tasks', newTask({ title: 'Footer', workstream: '  website ' }))).body.task;
    assert.equal(again.workstream, 'Website');
    assert.equal(again.projectId, websiteTask.projectId);
    ({ projects: [, website] } = await admin.tracker());
    [other] = (await admin.tracker()).projects;
    assert.deepEqual([other.name, website.name], ['Payroll', 'Website']);
    await admin.send('post', '/api/users', { name: 'Asha', email: 'asha@example.com', role: 'viewer', ownerId: people.Asha.id, password: 'Asha temporary 2026!' });
    await admin.send('post', '/api/users', { name: 'Ravi', email: 'ravi@example.com', role: 'assignee', ownerId: people.Ravi.id, password: 'Ravi temporary 2026!' });
    await admin.send('post', '/api/users', { name: 'Loner', email: 'loner@example.com', role: 'viewer', password: 'Loner temporary 2026!' });
    asha = await signIn('asha@example.com', 'Asha temporary 2026!');
    ravi = await signIn('ravi@example.com', 'Ravi temporary 2026!');
    loner = await signIn('loner@example.com', 'Loner temporary 2026!');
  });
  after(async () => db.close());

  test('before leading anything, a person can only ask (naming who), not manage tasks', async () => {
    assert.equal((await loner.send('post', '/api/tasks', newTask({ title: 'Nope', ownerId: people.Ravi.id }))).status, 403);
    assert.equal((await asha.send('post', '/api/tasks', newTask({ title: 'Nope' }))).status, 400);
    assert.equal((await asha.send('patch', `/api/tasks/${websiteTask.id}`, { title: 'Nope', version: websiteTask.version })).status, 403);
    assert.equal((await asha.send('post', `/api/tasks/${websiteTask.id}/archive`, { version: websiteTask.version })).status, 403);
  });

  test('an account not linked to a person cannot lead', async () => {
    assert.equal((await loner.send('post', `/api/projects/${website.id}/lead`)).status, 409);
  });

  test('choosing to lead a project makes you its admin, and only its admin', async () => {
    const led = await asha.send('post', `/api/projects/${website.id}/lead`);
    assert.equal(led.status, 200);
    assert.deepEqual(led.body.project.leads.map((item) => item.name), ['Asha']);
    assert.equal((await asha.send('post', `/api/projects/${website.id}/lead`)).status, 409);
    const added = await asha.send('post', '/api/tasks', newTask({ title: 'Contact form', ownerId: people.Ravi.id }));
    assert.equal(added.status, 201);
    assert.equal(added.body.task.assignedBy, 'Asha');
    const edited = await asha.send('patch', `/api/tasks/${websiteTask.id}`, { title: 'Home page v2', ownerId: people.Asha.id, version: websiteTask.version });
    assert.equal(edited.status, 200);
    websiteTask = edited.body.task;
    // Outside their projects a lead is like anyone else: they can ask someone, but not set status or leave it unassigned.
    assert.equal((await asha.send('post', '/api/tasks', newTask({ title: 'Elsewhere', workstream: 'Payroll' }))).status, 400);
    // A request keeps the status it's added with, but can't start as Completed before it's accepted.
    assert.equal((await asha.send('post', '/api/tasks', newTask({ title: 'Payroll ask', workstream: 'Payroll', status: 'Done', ownerId: people.Ravi.id }))).status, 400);
    const ask = await asha.send('post', '/api/tasks', newTask({ title: 'Payroll ask', workstream: 'Payroll', status: 'In progress', ownerId: people.Ravi.id }));
    assert.equal(ask.status, 201);
    assert.deepEqual([ask.body.task.status, ask.body.task.acceptance], ['In progress', 'pending']);
    assert.equal((await asha.send('post', '/api/tasks', newTask({ title: 'Brand new', workstream: 'Brand new project' }))).status, 403);
    assert.equal((await asha.send('patch', `/api/tasks/${websiteTask.id}`, { workstream: 'Payroll', version: websiteTask.version })).status, 403);
    assert.equal((await asha.send('patch', `/api/tasks/${otherTask.id}`, { title: 'Nope', version: otherTask.version })).status, 403);
    const archived = await asha.send('post', `/api/tasks/${websiteTask.id}/archive`, { version: websiteTask.version });
    assert.equal(archived.status, 200);
    assert.equal((await asha.send('post', `/api/tasks/${websiteTask.id}/restore`, { version: archived.body.task.version })).status, 200);
    assert.equal((await asha.send('post', `/api/tasks/${otherTask.id}/archive`, { version: otherTask.version })).status, 403);
    assert.equal((await asha.send('delete', `/api/tasks/${otherTask.id}`, { version: otherTask.version })).status, 403);
  });

  test('only the Super Admin adds projects; assignee leads see the whole project', async () => {
    assert.equal((await ravi.send('post', '/api/projects', { name: 'Mobile app' })).status, 403);
    const started = await admin.send('post', '/api/projects', { name: 'Mobile app' });
    assert.equal(started.status, 201);
    assert.deepEqual(started.body.project.leads, []);
    assert.equal((await admin.send('post', '/api/projects', { name: 'mobile APP' })).status, 409);
    const before = (await ravi.tracker()).tasks.map((task) => task.title).sort();
    assert.deepEqual(before, ['Contact form', 'Payroll ask']);
    await ravi.send('post', `/api/projects/${website.id}/lead`);
    const after = (await ravi.tracker()).tasks.map((task) => task.title).sort();
    assert.deepEqual(after, ['Contact form', 'Footer', 'Home page v2', 'Payroll ask']);
  });

  test('leads step down themselves; only HR removes someone else; every change is logged', async () => {
    assert.equal((await ravi.send('delete', `/api/projects/${website.id}/leads/${people.Asha.id}`)).status, 403);
    assert.equal((await ravi.send('delete', `/api/projects/${website.id}/leads/${people.Ravi.id}`)).status, 200);
    assert.equal((await admin.send('delete', `/api/owners/${people.Asha.id}`)).status, 409);
    const removed = await admin.send('delete', `/api/projects/${website.id}/leads/${people.Asha.id}`);
    assert.equal(removed.status, 200);
    assert.deepEqual(removed.body.project.leads, []);
    assert.equal((await asha.send('patch', `/api/tasks/${otherTask.id}`, { title: 'Nope', version: otherTask.version })).status, 403);
    const log = (await admin.agent.get('/api/audit')).body;
    const actions = (log.entries || log.items || log).map((entry) => entry.action);
    for (const action of ['became owner', 'created', 'stepped down as owner', 'removed owner']) assert.ok(actions.includes(action), action);
  });
});
