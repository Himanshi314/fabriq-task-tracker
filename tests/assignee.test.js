import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { openDatabase, now } from '../server/database.js';
import { createApp } from '../server/app.js';
import { bootstrapAdmin, hashPassword } from '../server/security.js';
import { randomUUID } from 'node:crypto';
import { openTestDatabase } from './helpers.js';

const adminPassword = 'Assignee suite admin 2026!';
const assigneePassword = 'Assignee suite member 2026!';
const config = { production: false, appOrigin: 'http://localhost:5173', timezone: 'Asia/Kolkata', trustProxy: 0 };
let db, app, admin, adminCsrf, departments;
const write = (agent, method, path, token, body = {}) => agent[method](path).set('Origin', config.appOrigin).set('X-CSRF-Token', token).send(body);

// Remembers passwords changed on first sign-in.
const passwords = new Map();
async function signIn(email, password) {
  const agent = request.agent(app);
  const current = passwords.get(email) || password;
  const login = await agent.post('/api/auth/login').send({ email, password: current });
  assert.equal(login.status, 200);
  if (!login.body.user.mustChangePassword) return { agent, csrf: login.body.csrfToken, user: login.body.user };
  const changed = await write(agent, 'post', '/api/auth/password', login.body.csrfToken, { currentPassword: current, newPassword: `${current} changed` });
  assert.equal(changed.status, 200);
  passwords.set(email, `${current} changed`);
  return { agent, csrf: changed.body.csrfToken, user: changed.body.user };
}

async function addTask(ownerId, title) {
  const response = await write(admin, 'post', '/api/tasks', adminCsrf, { title, departmentId: departments[0].id, workstream: 'Assignments', status: 'Not started', priority: 'High', ownerId, assigned: '2026-10-01', due: '2026-10-10', notes: 'HR brief' });
  assert.equal(response.status, 201);
  return response.body.task;
}

describe('Assignee access', { concurrency: false }, () => {
  before(async () => {
    db = await openTestDatabase({ seedTasks: true });
    await bootstrapAdmin(db, { name: 'HR Admin', email: 'hr@example.com', password: adminPassword });
    await db.prepare('UPDATE users SET must_change_password=0').run();
    app = await createApp(db, config);
    ({ agent: admin, csrf: adminCsrf } = await signIn('hr@example.com', adminPassword));
    departments = (await admin.get('/api/tracker')).body.departments;
  });
  after(async () => { await db?.close(); });

  test('creating an assignee links them to an owner with their name, reusing an existing one', async () => {
    const created = await write(admin, 'post', '/api/users', adminCsrf, { name: 'Ravi', email: 'ravi@example.com', role: 'assignee', password: assigneePassword });
    assert.equal(created.status, 201);
    assert.equal(created.body.user.role, 'assignee');
    const owners = (await admin.get('/api/tracker')).body.owners;
    const ravi = owners.find((item) => item.name === 'Ravi');
    assert.ok(ravi);
    assert.equal(created.body.user.ownerId, ravi.id);
    const again = await write(admin, 'post', '/api/users', adminCsrf, { name: 'ravi', email: 'ravi.two@example.com', role: 'assignee', password: assigneePassword });
    assert.equal(again.body.user.ownerId, ravi.id);
    assert.equal((await admin.get('/api/tracker')).body.owners.filter((item) => item.name.toLowerCase() === 'ravi').length, 1);
    const shashi = owners.find((item) => item.name === 'Shashi');
    const chosen = await write(admin, 'post', '/api/users', adminCsrf, { name: 'Shashi K', email: 'shashi@example.com', role: 'assignee', ownerId: shashi.id, password: assigneePassword });
    assert.equal(chosen.body.user.ownerId, shashi.id);
    assert.equal((await write(admin, 'post', '/api/users', adminCsrf, { name: 'Ghost', email: 'ghost@example.com', role: 'assignee', ownerId: randomUUID(), password: assigneePassword })).status, 400);
    const viewer = await write(admin, 'post', '/api/users', adminCsrf, { name: 'Plain viewer', email: 'plain@example.com', role: 'viewer', ownerId: shashi.id, password: assigneePassword });
    assert.equal(viewer.body.user.ownerId, '');
  });

  test('assignees only see their own tasks and can only update status and notes', async () => {
    const ravi = (await admin.get('/api/tracker')).body.owners.find((item) => item.name === 'Ravi');
    const mine = await addTask(ravi.id, 'Set up Ravi laptop');
    const assignee = await signIn('ravi@example.com', assigneePassword);
    const tracker = (await assignee.agent.get('/api/tracker')).body;
    assert.deepEqual(tracker.tasks.map((task) => task.id), [mine.id]);
    assert.deepEqual(tracker.owners.map((item) => item.id), [ravi.id]);

    const done = await write(assignee.agent, 'patch', `/api/tasks/${mine.id}`, assignee.csrf, { status: 'Done', notes: 'Laptop handed over.', version: mine.version });
    assert.equal(done.status, 200);
    assert.equal(done.body.task.status, 'Done');
    assert.equal(done.body.task.notes, 'Laptop handed over.');
    assert.equal(done.body.task.updatedBy, 'Ravi');
    assert.equal(done.body.task.title, mine.title);
    for (const body of [{ title: 'Renamed' }, { ownerId: '' }, { due: '2026-12-01' }, { priority: 'Low' }, { departmentId: departments[1].id }]) {
      assert.equal((await write(assignee.agent, 'patch', `/api/tasks/${mine.id}`, assignee.csrf, { ...body, version: done.body.task.version })).status, 400, JSON.stringify(body));
    }
    assert.equal((await write(assignee.agent, 'patch', `/api/tasks/${mine.id}`, assignee.csrf, { status: 'In progress', version: mine.version })).status, 409);

    const others = (await admin.get('/api/tracker')).body.tasks.find((task) => task.owner === 'Shashi');
    assert.equal((await write(assignee.agent, 'patch', `/api/tasks/${others.id}`, assignee.csrf, { status: 'Done', version: others.version })).status, 404);
    const log = (await admin.get('/api/audit')).body.entries[0];
    assert.equal(log.actor, 'Ravi');
    assert.equal(log.after.status, 'Done');
  });

  test('assignees cannot create, delete, export, manage accounts, owners or read the activity log', async () => {
    const assignee = await signIn('ravi@example.com', assigneePassword);
    const task = (await assignee.agent.get('/api/tracker')).body.tasks[0];
    for (const [method, path, body] of [
      ['post', '/api/tasks', {}], ['delete', `/api/tasks/${task.id}`, { version: task.version }],
      ['post', '/api/departments', { name: 'Nope' }], ['post', '/api/owners', { name: 'Nope' }], ['delete', `/api/owners/${task.ownerId}`, {}],
      ['post', '/api/users', {}], ['patch', `/api/users/${assignee.user.id}`, { role: 'admin' }], ['post', `/api/users/${assignee.user.id}/password`, { password: 'x'.repeat(20) }],
    ]) assert.equal((await write(assignee.agent, method, path, assignee.csrf, body)).status, 403, `${method} ${path}`);
    for (const path of ['/api/users', '/api/audit', '/api/reports/csv', '/api/reports/pdf']) assert.equal((await assignee.agent.get(path)).status, 403, path);
  });

  test('archived tasks disappear for their assignee and cannot be updated until restored', async () => {
    const ravi = (await admin.get('/api/tracker')).body.owners.find((item) => item.name === 'Ravi');
    const task = await addTask(ravi.id, 'Old Ravi errand');
    const assignee = await signIn('ravi@example.com', assigneePassword);
    assert.ok((await assignee.agent.get('/api/tracker')).body.tasks.some((item) => item.id === task.id));
    const archived = (await write(admin, 'post', `/api/tasks/${task.id}/archive`, adminCsrf, { version: task.version })).body.task;
    assert.ok(!(await assignee.agent.get('/api/tracker')).body.tasks.some((item) => item.id === task.id));
    assert.equal((await write(assignee.agent, 'patch', `/api/tasks/${task.id}`, assignee.csrf, { status: 'Done', version: archived.version })).status, 404);
    assert.equal((await write(assignee.agent, 'post', `/api/tasks/${task.id}/restore`, assignee.csrf, { version: archived.version })).status, 403);
    const restored = (await write(admin, 'post', `/api/tasks/${task.id}/restore`, adminCsrf, { version: archived.version })).body.task;
    assert.equal((await write(assignee.agent, 'patch', `/api/tasks/${task.id}`, assignee.csrf, { status: 'Done', version: restored.version })).status, 200);
  });

  test('viewers still cannot update tasks', async () => {
    const id = randomUUID();
    await db.prepare(`INSERT INTO users (id,name,email,password_hash,role,must_change_password,created_at,updated_at) VALUES (?,?,?,?,'viewer',0,?,?)`)
      .run(id, 'Viewer', 'viewer@example.com', await hashPassword(assigneePassword), now(), now());
    const viewer = await signIn('viewer@example.com', assigneePassword);
    const task = (await viewer.agent.get('/api/tracker')).body.tasks[0];
    assert.equal((await write(viewer.agent, 'patch', `/api/tasks/${task.id}`, viewer.csrf, { status: 'Done', version: task.version })).status, 403);
  });

  test('reassigning a task or relinking an account changes what the assignee sees', async () => {
    const tracker = (await admin.get('/api/tracker')).body;
    const ravi = tracker.owners.find((item) => item.name === 'Ravi');
    const shashi = tracker.owners.find((item) => item.name === 'Shashi');
    const task = await addTask(ravi.id, 'Order Ravi badge');
    let assignee = await signIn('ravi@example.com', assigneePassword);
    assert.ok((await assignee.agent.get('/api/tracker')).body.tasks.some((item) => item.id === task.id));
    const moved = await write(admin, 'patch', `/api/tasks/${task.id}`, adminCsrf, { ownerId: shashi.id, version: task.version });
    assert.equal(moved.status, 200);
    assert.ok(!(await assignee.agent.get('/api/tracker')).body.tasks.some((item) => item.id === task.id));
    assert.equal((await write(assignee.agent, 'patch', `/api/tasks/${task.id}`, assignee.csrf, { status: 'Done', version: moved.body.task.version })).status, 404);

    const relinked = await write(admin, 'patch', `/api/users/${assignee.user.id}`, adminCsrf, { ownerId: shashi.id });
    assert.equal(relinked.body.user.ownerId, shashi.id);
    assert.equal((await assignee.agent.get('/api/tracker')).status, 401);
    assignee = await signIn('ravi@example.com', assigneePassword);
    assert.ok((await assignee.agent.get('/api/tracker')).body.tasks.every((item) => item.ownerId === shashi.id));
    await write(admin, 'patch', `/api/users/${assignee.user.id}`, adminCsrf, { ownerId: ravi.id });
  });

  test('changing roles keeps the owner link consistent and linked owners cannot be removed', async () => {
    const users = (await admin.get('/api/users')).body.users;
    const plain = users.find((user) => user.email === 'plain@example.com');
    const promoted = await write(admin, 'patch', `/api/users/${plain.id}`, adminCsrf, { role: 'assignee' });
    assert.equal(promoted.status, 200);
    const owner = (await admin.get('/api/tracker')).body.owners.find((item) => item.name === 'Plain viewer');
    assert.equal(promoted.body.user.ownerId, owner.id);
    const blocked = await write(admin, 'delete', `/api/owners/${owner.id}`, adminCsrf);
    assert.equal(blocked.status, 409);
    assert.match(blocked.body.error, /linked to an assignee/);
    const demoted = await write(admin, 'patch', `/api/users/${plain.id}`, adminCsrf, { role: 'viewer' });
    assert.equal(demoted.body.user.ownerId, '');
    assert.equal((await write(admin, 'delete', `/api/owners/${owner.id}`, adminCsrf)).status, 204);
  });
});

test('an existing version 1 database upgrades with its accounts intact', async () => {
  const folder = await mkdtemp(path.join(tmpdir(), 'fabriq-upgrade-qa-'));
  const dbConfig = { localDbPath: path.join(folder, 'postgres'), seedTasks: false };
  let local;
  try {
    local = await openDatabase(dbConfig);
    // Rebuild the original version 1 users and tasks table shapes.
    await local.exec(`
      ALTER TABLE tasks DROP COLUMN assigned_by;
      ALTER TABLE tasks DROP COLUMN archived_at;
      ALTER TABLE tasks DROP COLUMN archived_by;
      DELETE FROM schema_migrations WHERE version=3;
      DROP INDEX users_owner;
      ALTER TABLE users DROP CONSTRAINT users_assignee_owner;
      ALTER TABLE users DROP COLUMN owner_id;
      ALTER TABLE users DROP CONSTRAINT users_role_check;
      ALTER TABLE users ADD CONSTRAINT users_role_check CHECK(role IN ('admin','viewer'));
      DELETE FROM schema_migrations WHERE version=2;
    `);
    await bootstrapAdmin(local, { name: 'HR Admin', email: 'hr@example.com', password: adminPassword });
    await local.close();
    local = await openDatabase(dbConfig);
    assert.deepEqual(await local.prepare('SELECT version FROM schema_migrations ORDER BY version').all(), [{ version: 1 }, { version: 2 }, { version: 3 }]);
    const user = await local.prepare("SELECT * FROM users WHERE email='hr@example.com'").get();
    assert.equal(user.role, 'admin');
    assert.equal(user.owner_id, null);
    const columns = (await local.prepare("SELECT column_name FROM information_schema.columns WHERE table_name='tasks' AND column_name IN ('assigned_by','archived_at','archived_by') ORDER BY column_name").all()).map((row) => row.column_name);
    assert.deepEqual(columns, ['archived_at', 'archived_by', 'assigned_by']);
    await assert.rejects(() => local.prepare(`INSERT INTO users (id,name,email,password_hash,role,created_at,updated_at) VALUES (?,?,?,?,'assignee',?,?)`).run(randomUUID(), 'No owner', 'none@example.com', 'x', now(), now()));
  } finally { await local?.close(); await rm(folder, { recursive: true, force: true }); }
});
