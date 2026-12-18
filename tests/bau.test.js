import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createApp } from '../server/app.js';
import { bootstrapAdmin } from '../server/security.js';
import { openTestDatabase } from './helpers.js';

// BAU: a task that comes back every working day (or the days chosen), ticked off one day at a time.
const config = { production: false, appOrigin: 'http://localhost:5173', timezone: 'Asia/Kolkata', trustProxy: 0, superAdminTasks: true };
const adminPassword = 'BAU suite admin 2026!';
let db, app;

async function signIn(email, password) {
  const agent = request.agent(app);
  let session = await agent.post('/api/auth/login').send({ company: 'fabriq', email, password });
  assert.equal(session.status, 200, JSON.stringify(session.body));
  if (session.body.user.mustChangePassword) session = await agent.post('/api/auth/password').set('Origin', config.appOrigin).set('X-CSRF-Token', session.body.csrfToken).send({ currentPassword: password, newPassword: `${password} changed` });
  const csrf = session.body.csrfToken;
  return { send: (method, path, body = {}) => agent[method](path).set('Origin', config.appOrigin).set('X-CSRF-Token', csrf).send(body), tracker: async () => (await agent.get('/api/tracker')).body };
}

describe('BAU tasks', () => {
  let admin, ravi, meera, people, departmentId, bau;
  const task = (patch) => ({ title: 'Task', departmentId, workstream: '', status: 'In progress', priority: 'Medium', ownerId: '', assigned: '', due: '', notes: '', ...patch });
  before(async () => {
    db = await openTestDatabase({ seedTasks: false });
    await bootstrapAdmin(db, { name: 'HR', email: 'hr@example.com', password: adminPassword });
    app = await createApp(db, config);
    admin = await signIn('hr@example.com', adminPassword);
    people = {};
    for (const name of ['Ravi', 'Meera']) {
      people[name] = (await admin.send('post', '/api/owners', { name })).body.item;
      await admin.send('post', '/api/users', { name, email: `${name.toLowerCase()}@example.com`, role: 'assignee', ownerId: people[name].id, password: `${name} temporary 2026!` });
    }
    departmentId = (await admin.tracker()).departments[0].id;
    ravi = await signIn('ravi@example.com', 'Ravi temporary 2026!');
    meera = await signIn('meera@example.com', 'Meera temporary 2026!');
  });
  after(async () => db.close());

  test('a BAU task is given, accepted without an end date, and keeps its repeat', async () => {
    const created = await admin.send('post', '/api/tasks', task({ title: 'Update the attendance sheet', ownerId: people.Ravi.id, repeat: 'daily' }));
    assert.equal(created.status, 201, JSON.stringify(created.body));
    bau = created.body.task;
    assert.equal(bau.repeat, 'daily');
    assert.equal(bau.acceptance, 'pending');
    // Not before accepting.
    assert.equal((await ravi.send('post', `/api/tasks/${bau.id}/bau`, { done: true })).status, 409);
    const accepted = await ravi.send('post', `/api/tasks/${bau.id}/accept`, { due: '', version: bau.version });
    assert.equal(accepted.status, 200, JSON.stringify(accepted.body));
    bau = accepted.body.task;
    // A normal task still needs a date to accept.
    const normal = (await admin.send('post', '/api/tasks', task({ title: 'One-off', ownerId: people.Ravi.id }))).body.task;
    assert.equal((await ravi.send('post', `/api/tasks/${normal.id}/accept`, { due: '', version: normal.version })).status, 400);
  });

  test('the person ticks it off for today, once, and can untick it', async () => {
    const ticked = await ravi.send('post', `/api/tasks/${bau.id}/bau`, { done: true });
    assert.equal(ticked.status, 200, JSON.stringify(ticked.body));
    assert.deepEqual(ticked.body.bauLog.map((item) => item.taskId), [bau.id]);
    assert.equal((await ravi.send('post', `/api/tasks/${bau.id}/bau`, { done: true })).status, 200);
    let mine = await ravi.tracker();
    assert.equal(mine.bauLog.filter((item) => item.day === mine.today).length, 1);
    // HR sees it in the log; someone else can't tick it.
    assert.equal((await admin.tracker()).bauLog.length, 1);
    assert.equal((await meera.send('post', `/api/tasks/${bau.id}/bau`, { done: true })).status, 403);
    assert.equal((await ravi.send('post', `/api/tasks/${bau.id}/bau`, { done: false })).status, 200);
    mine = await ravi.tracker();
    assert.equal(mine.bauLog.length, 0);
    // Meera doesn't see Ravi's BAU log.
    await ravi.send('post', `/api/tasks/${bau.id}/bau`, { done: true });
    assert.equal((await meera.tracker()).bauLog.length, 0);
  });

  test('a normal task can’t be ticked as BAU, a subtask can’t be BAU, and Done stops it', async () => {
    const normal = (await ravi.send('post', '/api/tasks', task({ title: 'Mine', ownerId: people.Ravi.id }))).body.task;
    assert.equal((await ravi.send('post', `/api/tasks/${normal.id}/bau`, { done: true })).status, 400);
    const sub = await admin.send('post', '/api/tasks', task({ title: 'Sub', ownerId: people.Ravi.id, parentId: normal.id, repeat: 'weekdays' }));
    assert.equal(sub.status, 400);
    const current = (await ravi.tracker()).tasks.find((item) => item.id === bau.id);
    const stopped = await admin.send('patch', `/api/tasks/${bau.id}`, { status: 'Done', version: current.version });
    assert.equal(stopped.status, 200, JSON.stringify(stopped.body));
    assert.equal(stopped.body.task.repeat, 'daily');
    assert.equal((await ravi.send('post', `/api/tasks/${bau.id}/bau`, { done: true })).status, 409);
  });

  test('BAU stays out of the company open and overdue numbers', async () => {
    const total = (stats) => Object.values(stats).reduce((sum, side) => sum + side.open + side.overdue, 0);
    const before = total((await admin.tracker()).companyStats);
    await admin.send('post', '/api/tasks', task({ title: 'Daily report', ownerId: people.Ravi.id, repeat: 'weekdays', due: '2020-01-01' }));
    assert.equal(total((await admin.tracker()).companyStats), before);
  });

  test('accepting always leaves a start date, the one chosen or today', async () => {
    const today = (await admin.tracker()).today;
    const one = (await admin.send('post', '/api/tasks', task({ title: 'Start chosen', ownerId: people.Ravi.id }))).body.task;
    const chosen = await ravi.send('post', `/api/tasks/${one.id}/accept`, { start: today, due: '2030-01-10', version: one.version });
    assert.equal(chosen.status, 200, JSON.stringify(chosen.body));
    assert.equal(chosen.body.task.assigned, today);
    const two = (await admin.send('post', '/api/tasks', task({ title: 'Start left out', ownerId: people.Ravi.id }))).body.task;
    const filled = await ravi.send('post', `/api/tasks/${two.id}/accept`, { due: '2030-01-10', version: two.version });
    assert.equal(filled.body.task.assigned, today);
    const three = (await admin.send('post', '/api/tasks', task({ title: 'Start after due', ownerId: people.Ravi.id }))).body.task;
    assert.equal((await ravi.send('post', `/api/tasks/${three.id}/accept`, { start: '2030-02-01', due: '2030-01-10', version: three.version })).status, 400);
  });

  test('the display (or Super Admin) sets the presenting order', async () => {
    const ids = [people.Meera.id, people.Ravi.id];
    assert.equal((await ravi.send('put', '/api/owners/display-order', { ids })).status, 403);
    assert.equal((await admin.send('put', '/api/owners/display-order', { ids: ['nobody'] })).status, 400);
    const saved = await admin.send('put', '/api/owners/display-order', { ids });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    const order = Object.fromEntries((await ravi.tracker()).owners.map((item) => [item.name, item.displayOrder]));
    assert.equal(order.Meera, 0);
    assert.equal(order.Ravi, 1);
    // The office display sets it from the screen; it still can't change anything else.
    await admin.send('post', '/api/users', { name: 'Office Screen', email: 'screen@example.com', role: 'display', password: 'Office screen 2026!' });
    const screen = await signIn('screen@example.com', 'Office screen 2026!');
    assert.equal((await screen.send('put', '/api/owners/display-order', { ids: [people.Ravi.id, people.Meera.id] })).status, 200);
    assert.equal((await screen.tracker()).owners.find((item) => item.name === 'Ravi').displayOrder, 0);
    assert.equal((await screen.send('post', '/api/tasks', task({ title: 'From the screen' }))).status, 403);
  });

  test('only the Super Admin changes someone\'s manager', async () => {
    const users = (await admin.send('get', '/api/users')).body.users;
    const target = users.find((item) => item.ownerId === people.Ravi.id);
    assert.ok(target);
    assert.equal((await ravi.send('put', `/api/users/${target.id}/manager`, { managerEmail: 'boss@example.com' })).status, 403);
    assert.equal((await admin.send('put', `/api/users/${target.id}/manager`, { managerEmail: target.email })).status, 400);
    assert.equal((await admin.send('put', `/api/users/${target.id}/manager`, { managerEmail: 'not-an-email' })).status, 400);
    const saved = await admin.send('put', `/api/users/${target.id}/manager`, { managerEmail: 'Boss@Example.com' });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    assert.equal(saved.body.user.managerEmail, 'boss@example.com');
    assert.equal((await admin.send('put', `/api/users/${target.id}/manager`, { managerEmail: '' })).body.user.managerEmail, '');
  });
});
