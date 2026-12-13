import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createApp } from '../server/app.js';
import { bootstrapAdmin } from '../server/security.js';
import { todayIn } from '../server/config.js';
import { openTestDatabase } from './helpers.js';

// Anyone can give anyone a task. The receiver accepts it with a committed date and time, or declines with a
// reason. Once accepted, the date only moves with a reason, and every move is counted and kept.
const config = { production: false, appOrigin: 'http://localhost:5173', timezone: 'Asia/Kolkata', trustProxy: 0 };
const adminPassword = 'Requests suite admin 2026!';
const today = todayIn(config.timezone);
const shift = (days) => new Date(Date.parse(`${today}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
let db, app;

async function signIn(email, password) {
  const agent = request.agent(app);
  let session = await agent.post('/api/auth/login').send({ company: 'fabriq', email, password });
  assert.equal(session.status, 200, JSON.stringify(session.body));
  if (session.body.user.mustChangePassword) session = await agent.post('/api/auth/password').set('Origin', config.appOrigin).set('X-CSRF-Token', session.body.csrfToken).send({ currentPassword: password, newPassword: `${password} changed` });
  const csrf = session.body.csrfToken;
  return { send: (method, path, body = {}) => agent[method](path).set('Origin', config.appOrigin).set('X-CSRF-Token', csrf).send(body), tracker: async () => (await agent.get('/api/tracker')).body };
}

describe('asking anyone to do something', () => {
  let admin, asha, ravi, meera, people, departmentId;
  const ask = (patch) => ({ title: 'Ask', departmentId, workstream: '', status: 'Not started', priority: 'Medium', ownerId: '', assigned: '', due: '', notes: '', ...patch });
  before(async () => {
    db = await openTestDatabase({ seedTasks: false });
    await bootstrapAdmin(db, { name: 'HR', email: 'hr@example.com', password: adminPassword });
    app = await createApp(db, config);
    admin = await signIn('hr@example.com', adminPassword);
    people = {};
    for (const name of ['Asha', 'Ravi', 'Meera']) {
      people[name] = (await admin.send('post', '/api/owners', { name })).body.item;
      await admin.send('post', '/api/users', { name, email: `${name.toLowerCase()}@example.com`, role: name === 'Asha' ? 'viewer' : 'assignee', ownerId: people[name].id, password: `${name} temporary 2026!` });
    }
    departmentId = (await admin.tracker()).departments[0].id;
    asha = await signIn('asha@example.com', 'Asha temporary 2026!');
    ravi = await signIn('ravi@example.com', 'Ravi temporary 2026!');
    meera = await signIn('meera@example.com', 'Meera temporary 2026!');
  });
  after(async () => db.close());

  let task;
  test('anyone linked asks anyone; it waits for them, and both of them see it', async () => {
    const sent = await asha.send('post', '/api/tasks', ask({ title: 'Review the deck', ownerId: people.Ravi.id, due: shift(5), notes: 'Slides 3–8' }));
    assert.equal(sent.status, 201, JSON.stringify(sent.body));
    task = sent.body.task;
    assert.deepEqual([task.acceptance, task.owner, task.assignedBy, task.workstream], ['pending', 'Ravi', 'Asha', '']);
    assert.ok((await ravi.tracker()).tasks.some((item) => item.id === task.id));
    // An ask you send stays visible to you even as an assignee.
    const mine = await ravi.send('post', '/api/tasks', ask({ title: 'Ravi asks Meera', ownerId: people.Meera.id }));
    assert.ok((await ravi.tracker()).tasks.some((item) => item.id === mine.body.task.id));
    assert.ok(!(await ravi.tracker()).tasks.some((item) => item.title === 'Nothing to do with Ravi'));
  });

  test('a task you give yourself needs no accepting', async () => {
    const own = await ravi.send('post', '/api/tasks', ask({ title: 'My own to-do', ownerId: people.Ravi.id }));
    assert.equal(own.body.task.acceptance, 'accepted');
    const edited = await ravi.send('patch', `/api/tasks/${own.body.task.id}`, { title: 'My own to-do, renamed', status: 'In progress', version: own.body.task.version });
    assert.equal(edited.status, 200);
  });

  test('until accepted, the asker can reshape the ask and the receiver can only answer it', async () => {
    const reshaped = await asha.send('patch', `/api/tasks/${task.id}`, { notes: 'Slides 3–10', version: task.version });
    assert.equal(reshaped.status, 200);
    task = reshaped.body.task;
    assert.equal((await ravi.send('patch', `/api/tasks/${task.id}`, { status: 'In progress', version: task.version })).status, 409);
    assert.equal((await meera.send('post', `/api/tasks/${task.id}/accept`, { due: shift(4), version: task.version })).status, 403);
    assert.equal((await ravi.send('post', `/api/tasks/${task.id}/accept`, { version: task.version })).status, 400);
    assert.equal((await ravi.send('post', `/api/tasks/${task.id}/decline`, { reason: '', version: task.version })).status, 400);
  });

  test('declining needs a reason; the asker then resends it to someone else or withdraws it', async () => {
    const declined = await ravi.send('post', `/api/tasks/${task.id}/decline`, { reason: 'On leave next week', version: task.version });
    assert.equal(declined.status, 200);
    assert.deepEqual([declined.body.task.acceptance, declined.body.task.declineReason], ['declined', 'On leave next week']);
    const resent = await asha.send('patch', `/api/tasks/${task.id}`, { ownerId: people.Meera.id, version: declined.body.task.version });
    assert.equal(resent.status, 200);
    assert.deepEqual([resent.body.task.acceptance, resent.body.task.owner, resent.body.task.declineReason], ['pending', 'Meera', '']);
    task = resent.body.task;
    const other = (await asha.send('post', '/api/tasks', ask({ title: 'Withdraw me', ownerId: people.Ravi.id }))).body.task;
    const withdrawn = await asha.send('post', `/api/tasks/${other.id}/archive`, { version: other.version });
    assert.equal(withdrawn.status, 200);
    assert.ok(withdrawn.body.task.archivedAt);
  });

  test('accepting sets the committed date and time; after that the asker can no longer change it', async () => {
    assert.equal((await meera.send('post', `/api/tasks/${task.id}/accept`, { due: shift(3), dueTime: '25:00', version: task.version })).status, 400);
    const accepted = await meera.send('post', `/api/tasks/${task.id}/accept`, { due: shift(3), dueTime: '16:00', version: task.version });
    assert.equal(accepted.status, 200);
    task = accepted.body.task;
    assert.deepEqual([task.acceptance, task.due, task.dueTime, task.dueChanges], ['accepted', shift(3), '16:00', 0]);
    assert.equal((await asha.send('patch', `/api/tasks/${task.id}`, { due: shift(9), version: task.version })).status, 403);
    assert.equal((await meera.send('post', `/api/tasks/${task.id}/decline`, { reason: 'Changed my mind', version: task.version })).status, 409);
    assert.equal((await meera.send('patch', `/api/tasks/${task.id}`, { status: 'In progress', version: task.version })).status, 200);
  });

  test('the committed date moves only with a reason; each move is counted and kept', async () => {
    task = (await admin.tracker()).tasks.find((item) => item.id === task.id);
    assert.equal((await admin.send('patch', `/api/tasks/${task.id}`, { due: shift(6), version: task.version })).status, 400);
    const byHr = await admin.send('patch', `/api/tasks/${task.id}`, { due: shift(6), dueReason: 'Client moved the review', version: task.version });
    assert.equal(byHr.status, 200);
    assert.equal(byHr.body.task.dueChanges, 1);
    assert.equal((await meera.send('post', `/api/tasks/${task.id}/due`, { due: shift(7), version: byHr.body.task.version })).status, 400);
    assert.equal((await ravi.send('post', `/api/tasks/${task.id}/due`, { due: shift(7), reason: 'Not mine', version: byHr.body.task.version })).status, 403);
    const moved = await meera.send('post', `/api/tasks/${task.id}/due`, { due: shift(7), dueTime: '11:00', reason: 'Waiting for final numbers', version: byHr.body.task.version });
    assert.equal(moved.status, 200);
    assert.deepEqual([moved.body.task.due, moved.body.task.dueTime, moved.body.task.dueChanges], [shift(7), '11:00', 2]);
    const history = (await asha.tracker()).dueChanges.filter((item) => item.taskId === task.id);
    assert.deepEqual(history.map((item) => [item.oldDue, item.newDue, item.reason, item.changedBy]), [[shift(3), shift(6), 'Client moved the review', 'HR'], [shift(6), shift(7), 'Waiting for final numbers', 'Meera']]);
  });

  test('moving an overdue date is marked as overdue in the history', async () => {
    const late = (await asha.send('post', '/api/tasks', ask({ title: 'Already late', ownerId: people.Meera.id }))).body.task;
    const accepted = (await meera.send('post', `/api/tasks/${late.id}/accept`, { due: shift(-2), version: late.version })).body.task;
    const moved = await meera.send('post', `/api/tasks/${late.id}/due`, { due: shift(2), reason: 'Vendor delay', version: accepted.version });
    assert.equal(moved.status, 200);
    const [entry] = (await meera.tracker()).dueChanges.filter((item) => item.taskId === late.id);
    assert.equal(entry.overdue, true);
  });

  test('accounts not linked to a person cannot ask; every answer is in the activity log', async () => {
    await admin.send('post', '/api/users', { name: 'Loner', email: 'loner@example.com', role: 'viewer', password: 'Loner temporary 2026!' });
    const loner = await signIn('loner@example.com', 'Loner temporary 2026!');
    assert.equal((await loner.send('post', '/api/tasks', ask({ title: 'Nope', ownerId: people.Ravi.id }))).status, 403);
    const body = (await admin.send('get', '/api/audit')).body;
    const actions = (body.entries || body).map((entry) => entry.action);
    for (const action of ['declined', 'assigned', 'accepted', 'changed due date']) assert.ok(actions.includes(action), action);
  });
});
