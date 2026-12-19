import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createApp } from '../server/app.js';
import { bootstrapAdmin } from '../server/security.js';
import { openTestDatabase } from './helpers.js';

// A task's person records who they are waiting on and why; the other person sees it as waiting on them.
// Dependencies are resolved, never deleted, and each change is in the activity log.
// Written when HR admins created every task; the Super Admin rule itself is tested in tests/super-admin.test.js.
const config = { production: false, appOrigin: 'http://localhost:5173', timezone: 'Asia/Kolkata', trustProxy: 0, superAdminTasks: true };
const adminPassword = 'Dependency suite admin 2026!';
let db, app, admin;

async function signIn(email, password) {
  const agent = request.agent(app);
  let session = await agent.post('/api/auth/login').send({ company: 'fabriq', email, password });
  assert.equal(session.status, 200, JSON.stringify(session.body));
  if (session.body.user.mustChangePassword) {
    session = await agent.post('/api/auth/password').set('Origin', config.appOrigin).set('X-CSRF-Token', session.body.csrfToken).send({ currentPassword: password, newPassword: `${password} changed` });
    assert.equal(session.status, 200);
  }
  const csrf = session.body.csrfToken;
  const send = (method, path, body = {}) => agent[method](path).set('Origin', config.appOrigin).set('X-CSRF-Token', csrf).send(body);
  return { agent, send };
}

describe('task dependencies', () => {
  let asha, ravi, task, ashaLogin, raviLogin;
  before(async () => {
    db = await openTestDatabase({ seedTasks: false });
    await bootstrapAdmin(db, { name: 'HR', email: 'hr@example.com', password: adminPassword });
    app = await createApp(db, config);
    admin = await signIn('hr@example.com', adminPassword);
    asha = (await admin.send('post', '/api/owners', { name: 'Asha' })).body.item;
    ravi = (await admin.send('post', '/api/owners', { name: 'Ravi' })).body.item;
    const departmentId = (await admin.agent.get('/api/tracker')).body.departments[0].id;
    task = (await admin.send('post', '/api/tasks', { title: 'Ship the site', departmentId, workstream: 'Website', status: 'In progress', priority: 'High', ownerId: asha.id, assigned: '', due: '', notes: '' })).body.task;
    for (const [name, owner] of [['asha', asha], ['ravi', ravi]]) {
      const created = await admin.send('post', '/api/users', { name, email: `${name}@example.com`, role: 'assignee', ownerId: owner.id, password: `${name} temporary 2026!` });
      assert.equal(created.status, 201, JSON.stringify(created.body));
    }
    ashaLogin = await signIn('asha@example.com', 'asha temporary 2026!');
    raviLogin = await signIn('ravi@example.com', 'ravi temporary 2026!');
  });
  after(async () => db.close());

  let dependency;
  test('the task’s person adds who they are waiting on, with a reason', async () => {
    const added = await ashaLogin.send('post', `/api/tasks/${task.id}/dependencies`, { ownerId: ravi.id, reason: 'Need the final copy for the home page' });
    assert.equal(added.status, 201, JSON.stringify(added.body));
    dependency = added.body.dependency;
    assert.equal(dependency.waitingOn, 'Ravi');
    assert.equal(dependency.taskOwner, 'Asha');
    assert.equal(dependency.createdBy, 'asha');
    assert.equal(dependency.resolvedAt, '');
    // Waiting on someone makes the task "Dependent on others" by itself.
    assert.equal(added.body.task.status, 'Dependent on others');
  });

  test('bad dependencies are refused', async () => {
    const path = `/api/tasks/${task.id}/dependencies`;
    assert.equal((await ashaLogin.send('post', path, { ownerId: asha.id, reason: 'Myself' })).status, 400);
    assert.equal((await ashaLogin.send('post', path, { ownerId: ravi.id, reason: 'Again' })).status, 409);
    assert.equal((await ashaLogin.send('post', path, { ownerId: ravi.id, reason: '' })).status, 400);
    assert.equal((await raviLogin.send('post', path, { ownerId: asha.id, reason: 'Not my task' })).status, 404);
  });

  test('the other person sees what is waiting on them, even on a task that is not theirs', async () => {
    const tracker = (await raviLogin.agent.get('/api/tracker')).body;
    assert.equal(tracker.tasks.length, 0);
    assert.deepEqual(tracker.dependencies.map((item) => [item.taskTitle, item.taskOwner, item.waitingOn]), [['Ship the site', 'Asha', 'Ravi']]);
  });

  test('only the task’s person or HR resolves it, once, and it is kept', async () => {
    const path = `/api/dependencies/${dependency.id}/resolve`;
    assert.equal((await raviLogin.send('post', path, {})).status, 404);
    const resolved = await ashaLogin.send('post', path, { note: 'Copy received' });
    assert.equal(resolved.status, 200);
    assert.equal(resolved.body.dependency.resolution, 'Copy received');
    assert.ok(resolved.body.dependency.resolvedAt);
    assert.equal((await ashaLogin.send('post', path, {})).status, 409);
    const tracker = (await admin.agent.get('/api/tracker')).body;
    assert.equal(tracker.dependencies.length, 1);
    // Nobody left to wait on: back to the status it had before.
    assert.equal(resolved.body.task.status, 'In progress');
    assert.equal(tracker.tasks.find((item) => item.id === task.id).status, 'In progress');
  });

  test('"Dependent on others" stays until the last person is resolved, and can’t be picked by hand', async () => {
    const departmentId = (await admin.agent.get('/api/tracker')).body.departments[0].id;
    const meera = (await admin.send('post', '/api/owners', { name: 'Meera' })).body.item;
    const fresh = { title: 'Launch the brochure', departmentId, workstream: '', status: 'Not started', priority: 'Low', ownerId: asha.id, assigned: '2026-01-05', due: '2026-01-30', notes: '' };
    assert.equal((await admin.send('post', '/api/tasks', { ...fresh, status: 'Dependent on others' })).status, 400);
    let brochure = (await admin.send('post', '/api/tasks', fresh)).body.task;
    assert.equal((await admin.send('patch', `/api/tasks/${brochure.id}`, { status: 'Dependent on others', version: brochure.version })).status, 400);

    const first = (await admin.send('post', `/api/tasks/${brochure.id}/dependencies`, { ownerId: ravi.id, reason: 'Copy' })).body;
    const second = (await admin.send('post', `/api/tasks/${brochure.id}/dependencies`, { ownerId: meera.id, reason: 'Print quote' })).body;
    assert.deepEqual([first.task.status, second.task.status], ['Dependent on others', 'Dependent on others']);
    const one = await admin.send('post', `/api/dependencies/${first.dependency.id}/resolve`, {});
    assert.equal(one.body.task.status, 'Dependent on others');
    const two = await admin.send('post', `/api/dependencies/${second.dependency.id}/resolve`, {});
    assert.equal(two.body.task.status, 'Not started');

    // If someone moves it on by hand while waiting, resolving later leaves their choice alone.
    brochure = (await admin.send('post', `/api/tasks/${brochure.id}/dependencies`, { ownerId: ravi.id, reason: 'Final sign-off' })).body;
    const done = await admin.send('patch', `/api/tasks/${brochure.task.id}`, { status: 'Done', version: brochure.task.version });
    assert.equal(done.status, 200);
    const later = await admin.send('post', `/api/dependencies/${brochure.dependency.id}/resolve`, {});
    assert.equal(later.body.task.status, 'Done');
  });

  test('a person named in a dependency is not deleted, and every change is in the activity log', async () => {
    assert.equal((await admin.send('delete', `/api/owners/${ravi.id}`)).status, 409);
    const log = (await admin.agent.get('/api/audit')).body;
    const actions = (log.entries || log.items || log).map((entry) => entry.action);
    assert.ok(actions.includes('added dependency'));
    assert.ok(actions.includes('resolved dependency'));
  });
});
