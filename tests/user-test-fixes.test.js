import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createApp } from '../server/app.js';
import { bootstrapAdmin } from '../server/security.js';
import { openTestDatabase } from './helpers.js';

// Problems found by using the tracker the way people do.
const config = { production: false, appOrigin: 'http://localhost:5173', timezone: 'Asia/Kolkata', trustProxy: 0, mailOutbox: [] };
let db, app, admin, asha, ravi, people, departmentId;

async function signIn(email, password) {
  const agent = request.agent(app);
  let session = await agent.post('/api/auth/login').send({ company: 'fabriq', email, password });
  if (session.body.user.mustChangePassword) session = await agent.post('/api/auth/password').set('Origin', config.appOrigin).set('X-CSRF-Token', session.body.csrfToken).send({ currentPassword: password, newPassword: `${password} changed` });
  const csrf = session.body.csrfToken;
  return { send: (method, path, body = {}) => agent[method](path).set('Origin', config.appOrigin).set('X-CSRF-Token', csrf).send(body), get: async (path) => (await agent.get(path)).body, text: async (path) => (await agent.get(path)).text };
}
before(async () => {
  db = await openTestDatabase({ seedTasks: false });
  await bootstrapAdmin(db, { name: 'Boss', email: 'boss@example.com', password: 'User test admin 2026!' });
  app = await createApp(db, config);
  admin = await signIn('boss@example.com', 'User test admin 2026!');
  people = {};
  for (const name of ['Asha', 'Ravi']) {
    people[name] = (await admin.send('post', '/api/owners', { name })).body.item;
    assert.equal((await admin.send('post', '/api/users', { name, email: `${name.toLowerCase()}@example.com`, role: 'assignee', ownerId: people[name].id, password: `${name} temporary 2026!` })).status, 201);
  }
  departmentId = (await admin.get('/api/tracker')).departments[0].id;
  asha = await signIn('asha@example.com', 'Asha temporary 2026!');
  ravi = await signIn('ravi@example.com', 'Ravi temporary 2026!');
});
after(async () => db?.close?.());

const body = (extra) => ({ departmentId, workstream: '', status: 'Not started', priority: 'Medium', assigned: '', due: '', notes: '', partners: [], ...extra });
const make = async (who, extra) => { const res = await who.send('post', '/api/tasks', body(extra)); assert.equal(res.status, 201, JSON.stringify(res.body)); return res.body.task; };

test('someone doing a task can complete it and add its missing dates in one go, but not move dates that way', async () => {
  const task = await make(admin, { title: 'Older task', ownerId: people.Asha.id });
  // Older tasks can be accepted without any dates.
  await db.prepare("UPDATE tasks SET acceptance='accepted',assigned='',due='' WHERE id=?").run(task.id);
  const now = (await asha.get('/api/tracker')).tasks.find((item) => item.id === task.id);
  assert.equal((await asha.send('patch', `/api/tasks/${task.id}`, { status: 'In progress', due: '2026-12-30', version: now.version })).status, 400);
  assert.equal((await asha.send('patch', `/api/tasks/${task.id}`, { status: 'Done', version: now.version })).status, 400);
  const done = await asha.send('patch', `/api/tasks/${task.id}`, { status: 'Done', assigned: '2026-12-18', due: '2026-12-19', version: now.version });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.deepEqual([done.body.task.status, done.body.task.due], ['Done', '2026-12-19']);
  assert.equal((await asha.send('patch', `/api/tasks/${task.id}`, { status: 'Done', due: '2026-12-25', version: done.body.task.version })).status, 400);
  assert.match(await admin.text('/api/reports/csv'), /"Completed on"/);
});

test('a due date can be moved but not wiped', async () => {
  const task = await make(asha, { title: 'Own dated', ownerId: people.Asha.id, assigned: '2026-12-18', due: '2026-12-28' });
  const wiped = await asha.send('patch', `/api/tasks/${task.id}`, { due: '', dueReason: 'No idea when', version: task.version });
  assert.equal(wiped.status, 400);
  assert.match(wiped.body.error, /can’t be removed/);
  assert.equal((await asha.send('patch', `/api/tasks/${task.id}`, { due: '2026-12-31', dueReason: 'Vendor is late', version: task.version })).status, 200);
});

test('whoever asked is told when it’s accepted, and that the date is later than asked', async () => {
  const task = await make(asha, { title: 'Book the room', ownerId: people.Ravi.id, due: '2026-12-24' });
  assert.equal((await ravi.send('post', `/api/tasks/${task.id}/accept`, { start: '2026-12-20', due: '2026-12-28', version: task.version })).status, 200);
  const bell = await asha.get('/api/notifications');
  assert.equal(bell.items[0].message, 'Ravi accepted “Book the room” and will finish by 28 Dec 2026 (you asked for 24 Dec 2026)');
  assert.ok(!bell.items.some((item) => /Invalid/.test(item.message)));
});

test('a finished task is no longer counted as waiting on anyone', async () => {
  const task = await make(asha, { title: 'Needs Ravi', ownerId: people.Asha.id, assigned: '2026-12-18', due: '2026-12-28' });
  const added = await asha.send('post', `/api/tasks/${task.id}/dependencies`, { ownerId: people.Ravi.id, reason: 'Sign-off' });
  assert.equal(added.status, 201, JSON.stringify(added.body));
  const find = async () => (await ravi.get('/api/tracker')).dependencies.find((item) => item.taskId === task.id);
  assert.equal((await find()).taskClosed, false);
  assert.equal((await asha.send('patch', `/api/tasks/${task.id}`, { status: 'Done', version: added.body.task.version })).status, 200);
  assert.equal((await find()).taskClosed, true);
});

test('the directory counts tasks the way the dashboard does', async () => {
  const before = (await asha.get('/api/people')).people.find((item) => item.ownerId === people.Ravi.id).tasks.total;
  await make(ravi, { title: 'Attendance', ownerId: people.Ravi.id, repeat: 'daily' });
  await make(ravi, { title: 'Someday', ownerId: people.Ravi.id, parked: true });
  assert.equal((await asha.get('/api/people')).people.find((item) => item.ownerId === people.Ravi.id).tasks.total, before);
});

test('two people can’t be set as each other’s manager', async () => {
  const users = (await admin.get('/api/users')).users;
  const id = (name) => users.find((item) => item.name === name).id;
  assert.equal((await admin.send('put', `/api/users/${id('Asha')}/manager`, { managerEmail: 'ravi@example.com' })).status, 200);
  const loop = await admin.send('put', `/api/users/${id('Ravi')}/manager`, { managerEmail: 'asha@example.com' });
  assert.equal(loop.status, 400);
  assert.match(loop.body.error, /Asha already reports to Ravi/);
});
