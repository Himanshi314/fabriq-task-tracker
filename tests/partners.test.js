import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createApp } from '../server/app.js';
import { bootstrapAdmin } from '../server/security.js';
import { openTestDatabase } from './helpers.js';

// One task, two people: both see it on their dashboards, both can update it; the Super Admin sees both.
// Written when HR admins created every task; the Super Admin rule itself is tested in tests/super-admin.test.js.
const config = { production: false, appOrigin: 'http://localhost:5173', timezone: 'Asia/Kolkata', trustProxy: 0, superAdminTasks: true };
const adminPassword = 'Partners suite admin 2026!';
let db, app;
async function signIn(email, password) {
  const agent = request.agent(app);
  let session = await agent.post('/api/auth/login').send({ company: 'fabriq', email, password });
  assert.equal(session.status, 200, JSON.stringify(session.body));
  if (session.body.user.mustChangePassword) session = await agent.post('/api/auth/password').set('Origin', config.appOrigin).set('X-CSRF-Token', session.body.csrfToken).send({ currentPassword: password, newPassword: `${password} changed` });
  const csrf = session.body.csrfToken;
  return { send: (method, path, body = {}) => agent[method](path).set('Origin', config.appOrigin).set('X-CSRF-Token', csrf).send(body), tracker: async () => (await agent.get('/api/tracker')).body };
}

describe('shared tasks', () => {
  let admin, arjun, priya, other, people, departmentId;
  before(async () => {
    db = await openTestDatabase({ seedTasks: false });
    await bootstrapAdmin(db, { name: 'HR', email: 'hr@example.com', password: adminPassword });
    app = await createApp(db, config);
    admin = await signIn('hr@example.com', adminPassword);
    people = {};
    for (const name of ['Arjun', 'Priya', 'Other']) {
      people[name] = (await admin.send('post', '/api/owners', { name })).body.item;
      await admin.send('post', '/api/users', { name, email: `${name.toLowerCase()}@example.com`, role: 'assignee', ownerId: people[name].id, password: `${name} temporary 2026!` });
    }
    departmentId = (await admin.tracker()).departments[0].id;
    arjun = await signIn('arjun@example.com', 'Arjun temporary 2026!');
    priya = await signIn('priya@example.com', 'Priya temporary 2026!');
    other = await signIn('other@example.com', 'Other temporary 2026!');
  });
  after(async () => db.close());

  test('a task given to two people shows on both dashboards and both can update it', async () => {
    const base = { departmentId, workstream: '', status: 'In progress', priority: 'Medium', assigned: '2026-12-10', due: '2026-12-20', notes: '' };
    const made = await admin.send('post', '/api/tasks', { ...base, title: 'Vendor list', ownerId: people.Arjun.id, partners: [people.Priya.id, people.Arjun.id, people.Priya.id] });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    assert.deepEqual(made.body.task.partners.map((p) => p.name), ['Priya']);
    const forPriya = (await priya.tracker()).tasks.find((t) => t.title === 'Vendor list');
    assert.ok(forPriya, 'Priya sees the shared task');
    assert.equal((await other.tracker()).tasks.length, 0);
    // Each person answers on their own, in any order. Priya accepts first and can start while Arjun hasn't answered.
    assert.equal(forPriya.partners[0].acceptance, 'pending');
    assert.equal((await priya.send('patch', `/api/tasks/${forPriya.id}`, { status: 'Done', version: forPriya.version })).status, 409);
    const priyaIn = await priya.send('post', `/api/tasks/${forPriya.id}/accept`, { due: '2026-12-18', dueTime: '16:00', version: forPriya.version });
    assert.equal(priyaIn.status, 200, JSON.stringify(priyaIn.body));
    assert.deepEqual([priyaIn.body.task.partners[0].acceptance, priyaIn.body.task.partners[0].due, priyaIn.body.task.acceptance], ['accepted', '2026-12-18', 'pending']);
    const started = await priya.send('patch', `/api/tasks/${forPriya.id}`, { status: 'In progress', version: priyaIn.body.task.version });
    assert.equal(started.status, 200, JSON.stringify(started.body));
    assert.equal(started.body.task.partners.length, 1, 'changing only the status keeps the people sharing it');
    // Arjun accepts later, with his own date.
    const accepted = await arjun.send('post', `/api/tasks/${forPriya.id}/accept`, { due: '2026-12-20', version: started.body.task.version });
    assert.equal(accepted.status, 200, JSON.stringify(accepted.body));
    const updated = await priya.send('patch', `/api/tasks/${forPriya.id}`, { status: 'Done', version: accepted.body.task.version });
    assert.equal(updated.status, 200, JSON.stringify(updated.body));
    assert.equal(updated.body.task.status, 'Done');
    assert.equal((await other.send('patch', `/api/tasks/${forPriya.id}`, { status: 'In progress', version: updated.body.task.version })).status, 404);
  });

  test('the people on a task can bring someone else in, and HR can take people off', async () => {
    const mine = (await arjun.send('post', '/api/tasks', { departmentId, workstream: '', status: 'Not started', priority: 'Low', assigned: '', due: '', notes: '', title: 'No-project errand', ownerId: people.Arjun.id })).body.task;
    assert.equal(mine.workstream, '');
    const shared = await arjun.send('patch', `/api/tasks/${mine.id}`, { partners: [people.Other.id], version: mine.version });
    assert.equal(shared.status, 200, JSON.stringify(shared.body));
    assert.ok((await other.tracker()).tasks.some((t) => t.id === mine.id));
    const removed = await admin.send('patch', `/api/tasks/${mine.id}`, { partners: [], version: shared.body.task.version });
    assert.deepEqual(removed.body.task.partners, []);
    assert.ok(!(await other.tracker()).tasks.some((t) => t.id === mine.id));
  });

  test('the people on a task park it for later and bring it back; others can’t', async () => {
    const base = { departmentId, workstream: '', status: 'In progress', priority: 'Low', assigned: '', due: '', notes: '' };
    const task = (await priya.send('post', '/api/tasks', { ...base, title: 'Someday idea', ownerId: people.Priya.id, partners: [people.Arjun.id] })).body.task;
    assert.equal((await other.send('post', `/api/tasks/${task.id}/park`, { version: task.version })).status, 403);
    const parked = await arjun.send('post', `/api/tasks/${task.id}/park`, { version: task.version });
    assert.equal(parked.status, 200, JSON.stringify(parked.body));
    assert.ok(parked.body.task.parkedAt);
    assert.equal(parked.body.task.status, task.status);
    assert.equal((await priya.send('post', `/api/tasks/${task.id}/today`, { picked: true })).status, 409);
    assert.equal((await priya.send('post', `/api/tasks/${task.id}/park`, { version: parked.body.task.version })).status, 409);
    const back = await priya.send('post', `/api/tasks/${task.id}/unpark`, { version: parked.body.task.version });
    assert.equal(back.status, 200);
    assert.equal(back.body.task.parkedAt, '');
  });
});
