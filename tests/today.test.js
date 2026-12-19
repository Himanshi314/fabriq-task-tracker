import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createApp } from '../server/app.js';
import { bootstrapAdmin } from '../server/security.js';
import { openTestDatabase } from './helpers.js';

// The daily to-do list: each person picks which of their own tasks they're doing today.
// Their project's leads and HR see the picks; nobody picks for someone else.
// Written when HR admins created every task; the Super Admin rule itself is tested in tests/super-admin.test.js.
const config = { production: false, appOrigin: 'http://localhost:5173', timezone: 'Asia/Kolkata', trustProxy: 0, superAdminTasks: true };
const adminPassword = 'Today suite admin 2026!';
let db, app;

async function signIn(email, password) {
  const agent = request.agent(app);
  let session = await agent.post('/api/auth/login').send({ company: 'fabriq', email, password });
  assert.equal(session.status, 200, JSON.stringify(session.body));
  if (session.body.user.mustChangePassword) session = await agent.post('/api/auth/password').set('Origin', config.appOrigin).set('X-CSRF-Token', session.body.csrfToken).send({ currentPassword: password, newPassword: `${password} changed` });
  const csrf = session.body.csrfToken;
  return { send: (method, path, body = {}) => agent[method](path).set('Origin', config.appOrigin).set('X-CSRF-Token', csrf).send(body), tracker: async () => (await agent.get('/api/tracker')).body };
}

describe('daily to-do list', () => {
  let admin, ravi, meera, lead, people, departmentId, mine, pending, done, theirs;
  const task = (patch) => ({ title: 'Task', departmentId, workstream: 'Website', status: 'In progress', priority: 'Medium', ownerId: '', assigned: '', due: '', notes: '', ...patch });
  before(async () => {
    db = await openTestDatabase({ seedTasks: false });
    await bootstrapAdmin(db, { name: 'HR', email: 'hr@example.com', password: adminPassword });
    app = await createApp(db, config);
    admin = await signIn('hr@example.com', adminPassword);
    people = {};
    for (const name of ['Ravi', 'Meera', 'Lead']) {
      people[name] = (await admin.send('post', '/api/owners', { name })).body.item;
      await admin.send('post', '/api/users', { name, email: `${name.toLowerCase()}@example.com`, role: 'assignee', ownerId: people[name].id, password: `${name} temporary 2026!` });
    }
    departmentId = (await admin.tracker()).departments[0].id;
    ravi = await signIn('ravi@example.com', 'Ravi temporary 2026!');
    meera = await signIn('meera@example.com', 'Meera temporary 2026!');
    lead = await signIn('lead@example.com', 'Lead temporary 2026!');
    const website = await admin.send('post', '/api/projects', { name: 'Website' });
    assert.equal(website.status, 201);
    assert.equal((await lead.send('post', `/api/projects/${website.body.project.id}/lead`)).status, 200);
    // Ravi's own tasks (given to himself, so already accepted), one HR ask he hasn't accepted, and Meera's task.
    mine = (await ravi.send('post', '/api/tasks', task({ title: 'Fix the footer', ownerId: people.Ravi.id }))).body.task;
    done = (await ravi.send('post', '/api/tasks', task({ title: 'Old thing', ownerId: people.Ravi.id, assigned: '2026-01-05', due: '2026-01-09' }))).body.task;
    await ravi.send('patch', `/api/tasks/${done.id}`, { status: 'Done', version: done.version });
    pending = (await admin.send('post', '/api/tasks', task({ title: 'HR ask', ownerId: people.Ravi.id }))).body.task;
    theirs = (await meera.send('post', '/api/tasks', task({ title: 'Meera’s own', ownerId: people.Meera.id }))).body.task;
  });
  after(async () => db.close());

  test('a task picked on more than one day and still not done shows how many days', async () => {
    assert.equal((await ravi.send('post', `/api/tasks/${mine.id}/today`, { picked: true })).status, 200);
    let row = (await ravi.tracker()).tasks.find((item) => item.id === mine.id);
    assert.equal(row.pickDays, 1);
    // He also picked it the two days before and didn't finish it.
    const by = (await db.prepare('SELECT picked_by FROM daily_picks WHERE task_id=?').get(mine.id)).picked_by;
    for (const day of ['2020-01-01', '2020-01-02']) await db.prepare('INSERT INTO daily_picks (day,owner_id,task_id,picked_by,picked_at) VALUES (?,?,?,?,?)').run(day, people.Ravi.id, mine.id, by, new Date().toISOString());
    row = (await ravi.tracker()).tasks.find((item) => item.id === mine.id);
    assert.equal(row.pickDays, 3);
    assert.ok(row.lastPicked > '2020-01-02');
    // His lead sees it too.
    assert.equal((await lead.tracker()).tasks.find((item) => item.id === mine.id).pickDays, 3);
    await db.prepare("DELETE FROM daily_picks WHERE day IN ('2020-01-01','2020-01-02')").run();
    assert.equal((await ravi.send('post', `/api/tasks/${mine.id}/today`, { picked: false })).status, 200);
    // Working days in a row: Thursday, Friday, then Monday is three in a row (the weekend doesn't count);
    // a gap on a working day (Wednesday 1 Jan) ends the run.
    for (const day of ['2019-12-31', '2020-01-02', '2020-01-03', '2020-01-06']) await db.prepare('INSERT INTO daily_picks (day,owner_id,task_id,picked_by,picked_at) VALUES (?,?,?,?,?)').run(day, people.Ravi.id, mine.id, by, new Date().toISOString());
    assert.equal((await ravi.tracker()).tasks.find((item) => item.id === mine.id).pickRun, 3);
    await db.prepare("DELETE FROM daily_picks WHERE day IN ('2019-12-31','2020-01-02','2020-01-03','2020-01-06')").run();
  });

  test('you pick your own accepted, open tasks for today', async () => {
    const picked = await ravi.send('post', `/api/tasks/${mine.id}/today`, { picked: true });
    assert.equal(picked.status, 200, JSON.stringify(picked.body));
    assert.deepEqual(picked.body.todayPicks.map((item) => item.taskId), [mine.id]);
    // Picking twice is harmless.
    assert.equal((await ravi.send('post', `/api/tasks/${mine.id}/today`, { picked: true })).status, 200);
    assert.equal((await ravi.tracker()).todayPicks.length, 1);
  });

  test('not someone else’s, not unaccepted, not done', async () => {
    assert.equal((await ravi.send('post', `/api/tasks/${theirs.id}/today`, { picked: true })).status, 403);
    assert.equal((await admin.send('post', `/api/tasks/${mine.id}/today`, { picked: true })).status, 403);
    assert.equal((await ravi.send('post', `/api/tasks/${pending.id}/today`, { picked: true })).status, 409);
    assert.equal((await ravi.send('post', `/api/tasks/${done.id}/today`, { picked: true })).status, 409);
    assert.equal((await ravi.send('post', `/api/tasks/${mine.id}/today`, { picked: 'yes' })).status, 400);
  });

  test('the project’s lead and HR see today’s picks; other people don’t', async () => {
    assert.deepEqual((await admin.tracker()).todayPicks.map((item) => [item.taskId, item.ownerId]), [[mine.id, people.Ravi.id]]);
    assert.deepEqual((await lead.tracker()).todayPicks.map((item) => item.taskId), [mine.id]);
    assert.deepEqual((await meera.tracker()).todayPicks, []);
  });

  test('taking a task off today’s list, and every change is logged', async () => {
    const removed = await ravi.send('post', `/api/tasks/${mine.id}/today`, { picked: false });
    assert.equal(removed.status, 200);
    assert.deepEqual(removed.body.todayPicks, []);
    const body = (await admin.send('get', '/api/audit')).body;
    const actions = (body.entries || body).map((entry) => entry.action);
    assert.ok(actions.includes('picked for today') && actions.includes('removed from today'));
  });
});
