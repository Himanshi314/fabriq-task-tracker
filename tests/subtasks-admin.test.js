import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createApp } from '../server/app.js';
import { bootstrapAdmin } from '../server/security.js';
import { sendWithGraph, resetGraphToken } from '../server/mail.js';
import { openTestDatabase } from './helpers.js';

const config = { production: false, appOrigin: 'http://localhost:5173', timezone: 'Asia/Kolkata', trustProxy: 0 };
let db, app;
async function signIn(email, password) {
  const agent = request.agent(app);
  const session = await agent.post('/api/auth/login').send({ company: 'fabriq', email, password });
  assert.equal(session.status, 200, JSON.stringify(session.body));
  return { agent, send: (method, path, body = {}) => agent[method](path).set('Origin', config.appOrigin).set('X-CSRF-Token', session.body.csrfToken).send(body) };
}
async function signUp(email, name) {
  const agent = request.agent(app);
  const session = await agent.post('/api/auth/signup').send({ company: 'fabriq', email, password: `${name} password 2026!` });
  assert.equal(session.status, 201, JSON.stringify(session.body));
  const send = (method, path, body = {}) => agent[method](path).set('Origin', config.appOrigin).set('X-CSRF-Token', session.body.csrfToken).send(body);
  const profile = await send('put', '/api/profile', { name, company: 'fabriq', managerEmail: '', working: [], leading: [] });
  assert.equal(profile.status, 200, JSON.stringify(profile.body));
  return { agent, send, ownerId: profile.body.user.ownerId, userId: profile.body.user.id };
}

describe('Admins and subtasks', () => {
  let admin, coordinator, member, helper, departmentId;
  const draft = (extra) => ({ title: 'A task', departmentId, workstream: '', status: 'Not started', priority: 'Medium', ownerId: '', assigned: '', due: '', notes: '', ...extra });
  const task = async (who, id) => (await who.agent.get('/api/tracker')).body.tasks.find((item) => item.id === id);
  before(async () => {
    db = await openTestDatabase({ seedTasks: false });
    await bootstrapAdmin(db, { name: 'Super Admin', email: 'boss@example.com', password: 'Super admin rule 2026!' });
    app = await createApp(db, config);
    const agent = request.agent(app);
    let session = await agent.post('/api/auth/login').send({ company: 'fabriq', email: 'boss@example.com', password: 'Super admin rule 2026!' });
    session = await agent.post('/api/auth/password').set('Origin', config.appOrigin).set('X-CSRF-Token', session.body.csrfToken).send({ currentPassword: 'Super admin rule 2026!', newPassword: 'Super admin rule 2026! new' });
    admin = { agent, send: (method, path, body = {}) => agent[method](path).set('Origin', config.appOrigin).set('X-CSRF-Token', session.body.csrfToken).send(body) };
    coordinator = await signUp('coord@example.com', 'Kavya Admin');
    member = await signUp('member@example.com', 'Ravi Member');
    helper = await signUp('helper@example.com', 'Anu Helper');
    departmentId = (await admin.agent.get('/api/tracker')).body.departments[0].id;
    assert.equal((await admin.send('patch', `/api/users/${coordinator.userId}`, { role: 'coordinator' })).status, 200);
    coordinator = { ...coordinator, ...await signIn('coord@example.com', 'Kavya Admin password 2026!') };
  });
  after(async () => db.close());

  test('members date their own tasks, move them with a reason, and finish only with both dates', async () => {
    const own = (await member.send('post', '/api/tasks', draft({ title: 'Dated by me', ownerId: member.ownerId }))).body.task;
    // No dates yet: it can't be marked Completed.
    const early = await member.send('patch', `/api/tasks/${own.id}`, { status: 'Done', version: own.version });
    assert.equal(early.status, 400);
    assert.match(early.body.error, /start date and a due date/);
    // The member sets the start and due dates on their own task.
    const dated = await member.send('patch', `/api/tasks/${own.id}`, { assigned: '2030-01-02', due: '2030-01-10', version: own.version });
    assert.equal(dated.status, 200, JSON.stringify(dated.body));
    assert.deepEqual([dated.body.task.assigned, dated.body.task.due], ['2030-01-02', '2030-01-10']);
    // Moving that date needs a reason, which the member can give.
    assert.equal((await member.send('patch', `/api/tasks/${own.id}`, { due: '2030-01-20', version: dated.body.task.version })).status, 400);
    const moved = await member.send('patch', `/api/tasks/${own.id}`, { due: '2030-01-20', dueReason: 'Vendor is late', version: dated.body.task.version });
    assert.equal(moved.status, 200, JSON.stringify(moved.body));
    assert.equal(moved.body.task.dueChanges, 1);
    // Completing records when.
    const done = await member.send('patch', `/api/tasks/${own.id}`, { status: 'Done', version: moved.body.task.version });
    assert.equal(done.status, 200, JSON.stringify(done.body));
    assert.ok(done.body.task.completedAt);
    const reopened = await member.send('patch', `/api/tasks/${own.id}`, { status: 'In progress', version: done.body.task.version });
    assert.equal(reopened.body.task.completedAt, '');
    // Asking someone else doesn't let you set their start date.
    const ask = (await member.send('post', '/api/tasks', draft({ title: 'For Anu', ownerId: helper.ownerId }))).body.task;
    const tried = await member.send('patch', `/api/tasks/${ask.id}`, { assigned: '2030-01-02', version: ask.version });
    assert.equal(tried.status, 200);
    assert.equal(tried.body.task.assigned, '');
  });

  test('a task can be parked straight away, and people sharing it add who it waits on', async () => {
    const parked = await member.send('post', '/api/tasks', { ...draft({ title: 'Later', ownerId: member.ownerId, partners: [helper.ownerId] }), parked: true });
    assert.equal(parked.status, 201, JSON.stringify(parked.body));
    assert.ok(parked.body.task.parkedAt);
    assert.equal((await member.send('post', '/api/tasks', { ...draft({ title: 'Done and parked', ownerId: member.ownerId, assigned: '2030-01-01', due: '2030-01-02', status: 'Done' }), parked: true })).status, 400);
    const waits = await helper.send('post', `/api/tasks/${parked.body.task.id}/dependencies`, { ownerId: coordinator.ownerId, reason: 'Needs the budget' });
    assert.equal(waits.status, 201, JSON.stringify(waits.body));
  });

  test('Admins see every task and run them, but can’t delete, restrict people or reset passwords', async () => {
    const theirs = await member.send('post', '/api/tasks', draft({ title: 'Ravi’s own task', ownerId: member.ownerId }));
    assert.equal(theirs.status, 201, JSON.stringify(theirs.body));
    // The organisation-wide view: an Admin's tracker holds everyone's tasks.
    assert.ok((await coordinator.agent.get('/api/tracker')).body.tasks.some((item) => item.id === theirs.body.task.id));
    // ...and edits them like a Super Admin.
    const edited = await coordinator.send('patch', `/api/tasks/${theirs.body.task.id}`, { priority: 'High', version: theirs.body.task.version });
    assert.equal(edited.status, 200, JSON.stringify(edited.body));
    assert.equal((await coordinator.send('delete', `/api/tasks/${theirs.body.task.id}`, { version: edited.body.task.version })).status, 403);
    // Access: Admins change roles, but not Super Admin, not themselves, and nothing else.
    assert.equal((await coordinator.agent.get('/api/users')).status, 200);
    assert.equal((await coordinator.send('patch', `/api/users/${helper.userId}`, { role: 'viewer' })).status, 200);
    assert.equal((await coordinator.send('patch', `/api/users/${helper.userId}`, { role: 'assignee' })).status, 200);
    // A changed role signs the person out; they sign in again.
    helper = { ...helper, ...await signIn('helper@example.com', 'Anu Helper password 2026!') };
    assert.equal((await coordinator.send('patch', `/api/users/${helper.userId}`, { role: 'admin' })).status, 403);
    assert.equal((await coordinator.send('patch', `/api/users/${helper.userId}`, { active: false })).status, 403);
    assert.equal((await coordinator.send('patch', `/api/users/${coordinator.userId}`, { role: 'assignee' })).status, 400);
    const boss = (await admin.agent.get('/api/users')).body.users.find((u) => u.email === 'boss@example.com');
    assert.equal((await coordinator.send('patch', `/api/users/${boss.id}`, { role: 'assignee' })).status, 403);
    assert.equal((await coordinator.send('post', `/api/users/${helper.userId}/password`, { password: 'Temporary pass 2026!x' })).status, 403);
    assert.equal((await coordinator.send('delete', `/api/users/${helper.userId}`, { confirmEmail: 'helper@example.com' })).status, 403);
    // The full activity log and the reports.
    const log = (await coordinator.agent.get('/api/audit')).body.entries;
    assert.ok(log.some((entry) => entry.entityType === 'user'));
    assert.equal((await coordinator.agent.get('/api/reports/csv')).status, 200);
    // Lead roles: Admins add them; only Super Admins delete.
    const added = await coordinator.send('post', '/api/lead-roles', { name: 'Reviewer' });
    assert.equal(added.status, 201);
    assert.equal((await coordinator.send('delete', `/api/lead-roles/${added.body.item.id}`)).status, 403);
  });

  test('a task is done only when all its subtasks are, and subtasks never run past it', async () => {
    const main = (await member.send('post', '/api/tasks', draft({ title: 'Launch', ownerId: member.ownerId, due: '2030-06-30' }))).body.task;
    // A subtask can't be due after the main task.
    const late = await member.send('post', '/api/tasks', draft({ title: 'Too late', ownerId: member.ownerId, due: '2030-07-01', parentId: main.id }));
    assert.equal(late.status, 400);
    assert.match(late.body.error, /due after its main task/);
    const one = await member.send('post', '/api/tasks', draft({ title: 'Write copy', ownerId: member.ownerId, assigned: '2030-06-01', due: '2030-06-20', parentId: main.id }));
    assert.equal(one.status, 201, JSON.stringify(one.body));
    assert.equal(one.body.task.parentId, main.id);
    assert.equal(one.body.task.parentTitle, 'Launch');
    const two = await member.send('post', '/api/tasks', draft({ title: 'Design banner', ownerId: helper.ownerId, parentId: main.id }));
    assert.equal(two.status, 201);
    // No subtasks of subtasks.
    assert.equal((await member.send('post', '/api/tasks', draft({ title: 'Deeper', ownerId: member.ownerId, parentId: one.body.task.id }))).status, 400);
    // The helper sees the subtask given to them, with its main task's name; they accept within the main date.
    const tooLate = await helper.send('post', `/api/tasks/${two.body.task.id}/accept`, { due: '2030-07-15', version: two.body.task.version });
    assert.equal(tooLate.status, 400);
    const accepted = await helper.send('post', `/api/tasks/${two.body.task.id}/accept`, { due: '2030-06-25', version: two.body.task.version });
    assert.equal(accepted.status, 200, JSON.stringify(accepted.body));
    // The main task's date can't move before a subtask's.
    let parent = await task(member, main.id);
    const earlier = await member.send('patch', `/api/tasks/${main.id}`, { due: '2030-06-22', dueReason: 'Sooner', version: parent.version });
    assert.equal(earlier.status, 400);
    assert.match(earlier.body.error, /subtasks are due as late as/);
    // The main task can't be marked done with subtasks still open.
    const early = await member.send('patch', `/api/tasks/${main.id}`, { status: 'Done', version: parent.version });
    assert.equal(early.status, 409);
    assert.match(early.body.error, /2 of 2 still open/);
    // Finishing subtasks: one done, then the last one done completes the main task by itself.
    const firstDone = await member.send('patch', `/api/tasks/${one.body.task.id}`, { status: 'Done', version: one.body.task.version });
    assert.equal(firstDone.status, 200, JSON.stringify(firstDone.body));
    assert.notEqual((await task(member, main.id)).status, 'Done');
    const lastDone = await helper.send('patch', `/api/tasks/${two.body.task.id}`, { status: 'Done', version: accepted.body.task.version });
    assert.equal(lastDone.status, 200, JSON.stringify(lastDone.body));
    parent = await task(member, main.id);
    assert.equal(parent.status, 'Done');
    // Reopening a subtask reopens the main task.
    const reopened = await member.send('patch', `/api/tasks/${one.body.task.id}`, { status: 'In progress', version: firstDone.body.task.version });
    assert.equal(reopened.status, 200);
    assert.equal((await task(member, main.id)).status, 'In progress');
    // Archiving the main task archives its subtasks; restoring brings them back.
    parent = await task(member, main.id);
    assert.equal((await admin.send('post', `/api/tasks/${main.id}/archive`, { version: parent.version })).status, 200);
    let all = (await admin.agent.get('/api/tracker')).body.tasks;
    assert.ok(all.filter((item) => item.parentId === main.id).every((item) => item.archivedAt));
    parent = all.find((item) => item.id === main.id);
    assert.equal((await admin.send('post', `/api/tasks/${main.id}/restore`, { version: parent.version })).status, 200);
    all = (await admin.agent.get('/api/tracker')).body.tasks;
    assert.ok(all.filter((item) => item.parentId === main.id).every((item) => !item.archivedAt));
    // Deleting the main task deletes its subtasks, and each deletion is logged.
    parent = all.find((item) => item.id === main.id);
    assert.equal((await admin.send('delete', `/api/tasks/${main.id}`, { version: parent.version })).status, 204);
    all = (await admin.agent.get('/api/tracker')).body.tasks;
    assert.ok(!all.some((item) => item.parentId === main.id));
    const log = JSON.stringify((await admin.agent.get('/api/audit')).body.entries);
    assert.ok(log.includes('deleted (with its main task)'));
  });

  test('only people on the task (or running it) add subtasks, and not to a finished task', async () => {
    const main = (await member.send('post', '/api/tasks', draft({ title: 'Ravi’s report', ownerId: member.ownerId }))).body.task;
    assert.equal((await helper.send('post', '/api/tasks', draft({ title: 'Sneaky', ownerId: helper.ownerId, parentId: main.id }))).status, 403);
    assert.equal((await coordinator.send('post', '/api/tasks', draft({ title: 'From the Admin', ownerId: member.ownerId, parentId: main.id }))).status, 201);
  });
});

test('Outlook (Microsoft Graph) emails sign in with the app registration and send as the mailbox', async () => {
  resetGraphToken();
  const calls = [];
  const fetcher = async (url, options) => {
    calls.push({ url, options });
    if (url.includes('login.microsoftonline.com')) return { ok: true, status: 200, json: async () => ({ access_token: 'token-1', expires_in: 3600 }) };
    return { ok: true, status: 202, json: async () => ({}) };
  };
  const mail = { provider: 'graph', tenantId: 'tenant-1', clientId: 'client-1', clientSecret: 'not-a-real-secret', from: 'fabrIQ Task Tracker <tasks@example.com>' };
  await sendWithGraph(mail, { to: 'ravi@example.com', subject: 'Hello', text: 'Hi', html: '<p>Hi</p>' }, fetcher);
  await sendWithGraph(mail, { to: 'anu@example.com', subject: 'Again', text: 'Hi' }, fetcher);
  assert.equal(calls.filter((call) => call.url.includes('login.microsoftonline.com')).length, 1, 'the token is reused');
  assert.ok(calls[0].url.includes('/tenant-1/oauth2/v2.0/token'));
  assert.equal(new URLSearchParams(calls[0].options.body).get('grant_type'), 'client_credentials');
  assert.ok(calls[1].url.endsWith('/users/tasks%40example.com/sendMail'));
  assert.equal(calls[1].options.headers.Authorization, 'Bearer token-1');
  const sent = JSON.parse(calls[1].options.body);
  assert.equal(sent.message.toRecipients[0].emailAddress.address, 'ravi@example.com');
  assert.equal(sent.message.body.contentType, 'HTML');
  // A refusal from Microsoft surfaces as an error.
  const refusing = async (url) => url.includes('login') ? { ok: true, status: 200, json: async () => ({ access_token: 't', expires_in: 3600 }) } : { ok: false, status: 403, json: async () => ({ error: { code: 'ErrorAccessDenied' } }) };
  resetGraphToken();
  await assert.rejects(() => sendWithGraph(mail, { to: 'x@example.com', subject: 's', text: 't' }, refusing), /ErrorAccessDenied/);
  resetGraphToken();
});
