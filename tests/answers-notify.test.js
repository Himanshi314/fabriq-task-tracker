import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createApp } from '../server/app.js';
import { bootstrapAdmin } from '../server/security.js';
import { openTestDatabase } from './helpers.js';

// Everyone on a task answers for themselves; declining, stepping out and moving a date need a reason, which
// notifies whoever gave the task and the person's manager (not Admins). The Super Admin gives tasks too,
// even where the old view-only setting is still switched on.
const outbox = [];
const config = { production: false, appOrigin: 'http://localhost:5173', timezone: 'Asia/Kolkata', trustProxy: 0, superAdminTasks: false, mailOutbox: outbox };
const adminPassword = 'Answers suite admin 2026!';
let db, app, admin, arjun, priya, maya, people, departmentId;

async function signIn(email, password) {
  const agent = request.agent(app);
  let session = await agent.post('/api/auth/login').send({ company: 'fabriq', email, password });
  assert.equal(session.status, 200, JSON.stringify(session.body));
  if (session.body.user.mustChangePassword) {
    session = await agent.post('/api/auth/password').set('Origin', config.appOrigin).set('X-CSRF-Token', session.body.csrfToken).send({ currentPassword: password, newPassword: `${password} changed` });
  }
  const csrf = session.body.csrfToken;
  return { send: (method, path, body = {}) => agent[method](path).set('Origin', config.appOrigin).set('X-CSRF-Token', csrf).send(body), get: async (path) => (await agent.get(path)).body };
}

before(async () => {
  db = await openTestDatabase({ seedTasks: false });
  await bootstrapAdmin(db, { name: 'HR Boss', email: 'boss@example.com', password: adminPassword });
  app = await createApp(db, config);
  admin = await signIn('boss@example.com', adminPassword);
  people = {};
  for (const name of ['Arjun', 'Priya', 'Maya']) people[name] = (await admin.send('post', '/api/owners', { name })).body.item;
  for (const name of ['Arjun', 'Priya', 'Maya']) {
    const made = await admin.send('post', '/api/users', { name, email: `${name.toLowerCase()}@example.com`, role: 'assignee', ownerId: people[name].id, password: `${name} temporary 2026!` });
    assert.equal(made.status, 201, JSON.stringify(made.body));
  }
  // Maya is Priya's manager.
  await db.prepare("UPDATE users SET manager_email='maya@example.com' WHERE email='priya@example.com'").run();
  departmentId = (await admin.get('/api/tracker')).departments[0].id;
  arjun = await signIn('arjun@example.com', 'Arjun temporary 2026!');
  priya = await signIn('priya@example.com', 'Priya temporary 2026!');
  maya = await signIn('maya@example.com', 'Maya temporary 2026!');
});
after(async () => db?.close?.());

const base = () => ({ departmentId, workstream: '', status: 'Not started', priority: 'High', assigned: '', due: '2026-12-30', notes: '' });

test('the Super Admin gives an urgent task; each person answers in their own time', async () => {
  const made = await admin.send('post', '/api/tasks', { ...base(), title: 'Urgent vendor call', ownerId: people.Arjun.id, partners: [people.Priya.id] });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  const task = made.body.task;
  assert.equal(task.acceptance, 'pending');
  assert.equal(task.partners[0].acceptance, 'pending');

  // Arjun accepts now; Priya hasn't answered and can't start yet, but Arjun can.
  const arjunIn = await arjun.send('post', `/api/tasks/${task.id}/accept`, { due: '2026-12-22', version: task.version });
  assert.equal(arjunIn.status, 200, JSON.stringify(arjunIn.body));
  assert.equal((await priya.send('patch', `/api/tasks/${task.id}`, { status: 'In progress', version: arjunIn.body.task.version })).status, 409);
  const moving = await arjun.send('patch', `/api/tasks/${task.id}`, { status: 'In progress', version: arjunIn.body.task.version });
  assert.equal(moving.status, 200, JSON.stringify(moving.body));

  // Priya declines: a reason is a must; the Super Admin (who gave it) and her manager Maya are told. Arjun isn't.
  assert.equal((await priya.send('post', `/api/tasks/${task.id}/decline`, { reason: '', version: moving.body.task.version })).status, 400);
  const declined = await priya.send('post', `/api/tasks/${task.id}/decline`, { reason: 'Travelling to site all week', version: moving.body.task.version });
  assert.equal(declined.status, 200, JSON.stringify(declined.body));
  assert.deepEqual([declined.body.task.partners[0].acceptance, declined.body.task.partners[0].declineReason], ['declined', 'Travelling to site all week']);
  const bossBell = await admin.get('/api/notifications');
  // Arjun accepting is in the bell too.
  assert.equal(bossBell.unread, 2);
  assert.match(bossBell.items[1].message, /Arjun accepted “Urgent vendor call” and will finish by 22 Dec 2026$/);
  assert.match(bossBell.items[0].message, /Priya declined “Urgent vendor call”/);
  assert.equal(bossBell.items[0].reason, 'Travelling to site all week');
  assert.equal((await maya.get('/api/notifications')).unread, 1);
  assert.equal((await arjun.get('/api/notifications')).unread, 0);
  assert.ok(outbox.some((mail) => mail.to === 'maya@example.com' && /Travelling to site all week/.test(mail.text)));

  // Asked again, Priya accepts with her own date and starts.
  const again = await admin.send('post', `/api/tasks/${task.id}/people/${people.Priya.id}/reask`, { version: declined.body.task.version });
  assert.equal(again.status, 200, JSON.stringify(again.body));
  assert.equal(again.body.task.partners[0].acceptance, 'pending');
  const priyaIn = await priya.send('post', `/api/tasks/${task.id}/accept`, { due: '2026-12-24', dueTime: '11:00', version: again.body.task.version });
  assert.equal(priyaIn.status, 200, JSON.stringify(priyaIn.body));
  assert.equal(priyaIn.body.task.due, '2026-12-22', 'her date is her own; the task keeps Arjun’s');
  assert.equal(priyaIn.body.task.partners[0].due, '2026-12-24');

  // Moving her date needs a reason and notifies; the task's date stays.
  assert.equal((await priya.send('post', `/api/tasks/${task.id}/due`, { due: '2026-12-26', reason: '', version: priyaIn.body.task.version })).status, 400);
  const moved = await priya.send('post', `/api/tasks/${task.id}/due`, { due: '2026-12-26', reason: 'Vendor moved the call', version: priyaIn.body.task.version });
  assert.equal(moved.status, 200, JSON.stringify(moved.body));
  assert.deepEqual([moved.body.task.partners[0].due, moved.body.task.due, moved.body.task.dueChanges], ['2026-12-26', '2026-12-22', 1]);
  assert.match((await maya.get('/api/notifications')).items[0].message, /moved the date of “Urgent vendor call”/);

  // Arjun steps out later, with a reason; the task goes back to the Super Admin as declined. Priya keeps working.
  assert.equal((await arjun.send('post', `/api/tasks/${task.id}/withdraw`, { reason: 'x', version: moved.body.task.version })).status, 400);
  const out = await arjun.send('post', `/api/tasks/${task.id}/withdraw`, { reason: 'Pulled onto the audit', version: moved.body.task.version });
  assert.equal(out.status, 200, JSON.stringify(out.body));
  assert.deepEqual([out.body.task.acceptance, out.body.task.declineReason], ['declined', 'Pulled onto the audit']);
  assert.match((await admin.get('/api/notifications')).items[0].message, /Arjun stepped out of “Urgent vendor call”/);
  const stillOn = await priya.send('patch', `/api/tasks/${task.id}`, { status: 'Blocked', version: out.body.task.version });
  assert.equal(stillOn.status, 200, JSON.stringify(stillOn.body));

  // Reasons are in the activity log for Admins.
  const log = (await admin.get('/api/audit'));
  const actions = (log.entries || log.items || []).map((entry) => entry.action);
  for (const action of ['declined', 'stepped out', 'changed their date']) assert.ok(actions.includes(action), action);

  // Marking read clears the bell.
  const read = await admin.send('post', '/api/notifications/read', {});
  assert.equal(read.body.unread, 0);
});

test('only whoever gave the task or its managers ask again; only the people on it answer', async () => {
  const task = (await admin.send('post', '/api/tasks', { ...base(), title: 'Second ask', ownerId: people.Arjun.id })).body.task;
  assert.equal((await priya.send('post', `/api/tasks/${task.id}/accept`, { due: '2026-12-20', version: task.version })).status, 403);
  const declined = (await arjun.send('post', `/api/tasks/${task.id}/decline`, { reason: 'On leave', version: task.version })).body.task;
  assert.equal((await priya.send('post', `/api/tasks/${task.id}/people/${people.Arjun.id}/reask`, { version: declined.version })).status, 403);
  const again = await admin.send('post', `/api/tasks/${task.id}/people/${people.Arjun.id}/reask`, { version: declined.version });
  assert.equal(again.status, 200);
  assert.equal(again.body.task.acceptance, 'pending');
});
