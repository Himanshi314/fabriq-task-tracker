import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createApp } from '../server/app.js';
import { bootstrapAdmin } from '../server/security.js';
import { openTestDatabase } from './helpers.js';

// Who can do what:
// - Super Admins (a couple of people): full control over everyone's data, and the only ones who delete.
// - Admins (stored as "coordinator"): add the company's projects and departments; otherwise regular members.
// - Members: give and share tasks with anyone; a project's owners run that project's tasks.
const config = { production: false, appOrigin: 'http://localhost:5173', timezone: 'Asia/Kolkata', trustProxy: 0 };
let db, app;
async function signIn(email, password) {
  const agent = request.agent(app);
  const session = await agent.post('/api/auth/login').send({ company: 'fabriq', email, password });
  assert.equal(session.status, 200, JSON.stringify(session.body));
  return { agent, send: (method, path, body = {}) => agent[method](path).set('Origin', config.appOrigin).set('X-CSRF-Token', session.body.csrfToken).send(body) };
}
async function signUp(email, name, extra = {}) {
  const agent = request.agent(app);
  const session = await agent.post('/api/auth/signup').send({ company: 'fabriq', email, password: `${name} password 2026!` });
  assert.equal(session.status, 201, JSON.stringify(session.body));
  const send = (method, path, body = {}) => agent[method](path).set('Origin', config.appOrigin).set('X-CSRF-Token', session.body.csrfToken).send(body);
  const profile = await send('put', '/api/profile', { name, company: 'fabriq', managerEmail: '', working: [], leading: [], ...extra });
  assert.equal(profile.status, 200, JSON.stringify(profile.body));
  return { agent, send, ownerId: profile.body.user.ownerId, userId: profile.body.user.id };
}

describe('Super Admins, Admins and members', () => {
  let admin, coordinator, owner, member, departmentId;
  before(async () => {
    db = await openTestDatabase({ seedTasks: false });
    await bootstrapAdmin(db, { name: 'Super Admin', email: 'boss@example.com', password: 'Super admin rule 2026!' });
    app = await createApp(db, config);
    const agent = request.agent(app);
    let session = await agent.post('/api/auth/login').send({ company: 'fabriq', email: 'boss@example.com', password: 'Super admin rule 2026!' });
    session = await agent.post('/api/auth/password').set('Origin', config.appOrigin).set('X-CSRF-Token', session.body.csrfToken).send({ currentPassword: 'Super admin rule 2026!', newPassword: 'Super admin rule 2026! new' });
    admin = { agent, send: (method, path, body = {}) => agent[method](path).set('Origin', config.appOrigin).set('X-CSRF-Token', session.body.csrfToken).send(body) };
    coordinator = await signUp('coord@example.com', 'Kavya Admin');
    owner = await signUp('owner@example.com', 'Meena Owner');
    member = await signUp('member@example.com', 'Ravi Member', { managerEmail: 'owner@example.com' });
    departmentId = (await admin.agent.get('/api/tracker')).body.departments[0].id;
    // A Super Admin makes Kavya an Admin; her sessions end, so she signs in again.
    assert.equal((await admin.send('patch', `/api/users/${coordinator.userId}`, { role: 'coordinator' })).status, 200);
    coordinator = { ...coordinator, ...await signIn('coord@example.com', 'Kavya Admin password 2026!') };
  });
  after(async () => db.close());

  test('Super Admins give tasks to anyone and are the only ones who delete', async () => {
    const draft = { title: 'From the Super Admin', departmentId, workstream: '', status: 'Not started', priority: 'Medium', ownerId: member.ownerId, assigned: '', due: '', notes: '' };
    const given = await admin.send('post', '/api/tasks', draft);
    assert.equal(given.status, 201, JSON.stringify(given.body));
    assert.equal(given.body.task.acceptance, 'pending');
    const seen = (await admin.agent.get('/api/tracker')).body;
    assert.equal(seen.superAdminTasks, true);
    // Only Super Admins delete, and every deletion is kept in the activity log.
    const own = await member.send('post', '/api/tasks', { ...draft, title: 'Mine to delete?', ownerId: member.ownerId });
    assert.equal((await member.send('delete', `/api/tasks/${own.body.task.id}`, { version: own.body.task.version })).status, 403);
    assert.equal((await coordinator.send('delete', `/api/tasks/${own.body.task.id}`, { version: own.body.task.version })).status, 403);
    assert.equal((await admin.send('delete', `/api/tasks/${own.body.task.id}`, { version: own.body.task.version })).status, 204);
    const log = (await admin.agent.get('/api/audit')).body.entries || (await admin.agent.get('/api/audit')).body.items || [];
    assert.ok(JSON.stringify(log).includes('Mine to delete?'));
  });

  test('Admins add projects and departments; members can’t', async () => {
    assert.equal((await coordinator.send('post', '/api/projects', { name: 'Arka' })).status, 201);
    assert.equal((await coordinator.send('post', '/api/departments', { name: 'Finance' })).status, 201);
    assert.equal((await member.send('post', '/api/projects', { name: 'Side project' })).status, 403);
    assert.equal((await member.send('post', '/api/departments', { name: 'Side team' })).status, 403);
    // Adding a project doesn't make the Admin its owner; people choose that themselves.
    const arka = (await coordinator.agent.get('/api/tracker')).body.projects.find((item) => item.name === 'Arka');
    assert.deepEqual(arka.leads, []);
    // Admins see the accounts (to change access) but don't delete departments.
    assert.equal((await coordinator.agent.get('/api/users')).status, 200);
    const finance = (await coordinator.agent.get('/api/tracker')).body.departments.find((item) => item.name === 'Finance');
    assert.equal((await coordinator.send('delete', `/api/departments/${finance.id}`)).status, 403);
    // Admins still work like everyone else.
    const task = await coordinator.send('post', '/api/tasks', { title: 'Admin gives a task', departmentId, workstream: '', status: 'Not started', priority: 'Low', ownerId: member.ownerId, assigned: '', due: '', notes: '' });
    assert.equal(task.status, 201, JSON.stringify(task.body));
  });

  test('project owners transfer ownership; everyone sees the directory', async () => {
    const arka = (await owner.agent.get('/api/tracker')).body.projects.find((item) => item.name === 'Arka');
    assert.equal((await owner.send('post', `/api/projects/${arka.id}/lead`)).status, 200);
    // Someone else can't hand over Meena's project; she can.
    assert.equal((await member.send('post', `/api/projects/${arka.id}/transfer`, { fromOwnerId: owner.ownerId, toOwnerId: member.ownerId })).status, 403);
    const moved = await owner.send('post', `/api/projects/${arka.id}/transfer`, { fromOwnerId: owner.ownerId, toOwnerId: member.ownerId });
    assert.equal(moved.status, 200, JSON.stringify(moved.body));
    assert.deepEqual(moved.body.project.leads.map((item) => item.ownerId), [member.ownerId]);
    const people = await member.agent.get('/api/people');
    assert.equal(people.status, 200);
    assert.ok(people.body.people.some((person) => person.email === 'owner@example.com'));
  });

  test('only Super Admins can sign in without choosing a company', async () => {
    const neutral = (email, password) => request(app).post('/api/auth/login').send({ company: 'joint', email, password });
    assert.equal((await neutral('boss@example.com', 'Super admin rule 2026! new')).status, 200);
    const refused = await neutral('member@example.com', 'Ravi Member password 2026!');
    assert.equal(refused.status, 400);
    assert.match(refused.body.error, /only for Super Admins/);
    assert.equal((await neutral('boss@example.com', 'wrong password')).status, 401);
  });

  test('the office display sees the whole board, stays signed in, and changes nothing', async () => {
    const made = await admin.send('post', '/api/users', { name: 'Office Screen', email: 'screen@example.com', role: 'display', password: 'Office screen 2026!' });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    const agent = request.agent(app);
    let session = await agent.post('/api/auth/login').send({ company: 'joint', email: 'screen@example.com', password: 'Office screen 2026!' });
    assert.equal(session.status, 200, JSON.stringify(session.body));
    const cookie = session.headers['set-cookie'].join(';');
    assert.match(cookie, /Max-Age=7776000/);
    // The first sign-in still swaps the temporary password, then it only looks.
    session = await agent.post('/api/auth/password').set('Origin', config.appOrigin).set('X-CSRF-Token', session.body.csrfToken).send({ currentPassword: 'Office screen 2026!', newPassword: 'Office screen 2027!' });
    assert.equal(session.status, 200, JSON.stringify(session.body));
    const send = (method, path, body = {}) => agent[method](path).set('Origin', config.appOrigin).set('X-CSRF-Token', session.body.csrfToken).send(body);
    const board = await agent.get('/api/tracker');
    assert.equal(board.status, 200, JSON.stringify(board.body));
    const all = await admin.agent.get('/api/tracker');
    assert.equal(board.body.tasks.length, all.body.tasks.length);
    assert.ok(board.body.tasks.length > 0);
    const task = board.body.tasks[0];
    for (const [method, path, body] of [['post', '/api/tasks', { title: 'Nope' }], ['patch', `/api/tasks/${task.id}`, { version: task.version, status: 'Done' }], ['post', '/api/projects', { name: 'Nope' }], ['put', '/api/profile', { name: 'Screen' }]]) {
      const refused = await send(method, path, body);
      assert.equal(refused.status, 403, `${method} ${path}`);
      assert.match(refused.body.error, /view-only/);
    }
    assert.equal((await agent.get('/api/users')).status, 403);
    // Its activity log follows the board: every task and project change, no account changes.
    const log = await agent.get('/api/audit');
    assert.equal(log.status, 200);
    assert.ok(log.body.entries.some((entry) => entry.entityType === 'task'));
    assert.ok(log.body.entries.every((entry) => ['task', 'project'].includes(entry.entityType)));
    assert.equal((await send('post', '/api/auth/logout')).status, 204);
  });

  test('a signed-up account turned into the office display stops being a person', async () => {
    const screen = await signUp('tv@example.com', 'Lobby Screen', { managerEmail: 'boss@example.com' });
    const users = (await admin.agent.get('/api/users')).body.users;
    const account = users.find((item) => item.email === 'tv@example.com');
    const changed = await admin.send('patch', `/api/users/${account.id}`, { role: 'display' });
    assert.equal(changed.status, 200, JSON.stringify(changed.body));
    assert.equal(changed.body.user.role, 'display');
    assert.equal(changed.body.user.ownerId, '');
    assert.equal(changed.body.user.managerEmail, '');
    const tracker = (await admin.agent.get('/api/tracker')).body;
    assert.ok(!tracker.owners.some((owner) => owner.id === screen.ownerId), 'nobody can assign tasks to the screen');
    assert.ok(!(await admin.agent.get('/api/people')).body.people.some((person) => person.email === 'tv@example.com'));
  });
});
