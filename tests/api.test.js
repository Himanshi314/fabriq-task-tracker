import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { openDatabase, now } from '../server/database.js';
import { createApp } from '../server/app.js';
import { bootstrapAdmin, hashPassword } from '../server/security.js';
import { readConfig } from '../server/config.js';
import { randomUUID } from 'node:crypto';
import { openTestDatabase } from './helpers.js';

const initialPassword = 'Temporary admin password 2026!';
const adminPassword = 'My new admin password 2026!';
const viewerPassword = 'Viewer test password 2026!';
// Written when HR admins created every task; the Super Admin rule itself is tested in tests/super-admin.test.js.
const config = { production: false, appOrigin: 'http://localhost:5173', timezone: 'Asia/Kolkata', trustProxy: 0, superAdminTasks: true };
let db, app, admin, viewer, adminCsrf, viewerCsrf, departments, owner;
const write = (agent, method, path, token, body = {}) => agent[method](path).set('Origin', config.appOrigin).set('X-CSRF-Token', token).send(body);

describe('Shared task tracker API', { concurrency: false }, () => {
  before(async () => {
    db = await openTestDatabase({ seedTasks: true });
    await bootstrapAdmin(db, { name: 'HR Admin', email: 'hr@example.com', password: initialPassword });
    app = await createApp(db, config);
    admin = request.agent(app);
    const login = await admin.post('/api/auth/login').send({ company: 'fabriq', email: 'hr@example.com', password: initialPassword });
    assert.equal(login.status, 200);
    assert.equal(login.body.user.mustChangePassword, true);
    assert.equal((await admin.get('/api/tracker')).status, 403);
    const changed = await write(admin, 'post', '/api/auth/password', login.body.csrfToken, { currentPassword: initialPassword, newPassword: adminPassword });
    assert.equal(changed.status, 200);
    adminCsrf = changed.body.csrfToken;
    const id = randomUUID();
    await db.prepare(`INSERT INTO users (id,name,email,password_hash,role,must_change_password,created_at,updated_at)
      VALUES (?,?,?,?,'viewer',0,?,?)`).run(id, 'Viewer', 'viewer@example.com', await hashPassword(viewerPassword), now(), now());
    viewer = request.agent(app);
    const viewLogin = await viewer.post('/api/auth/login').send({ company: 'fabriq', email: 'viewer@example.com', password: viewerPassword });
    assert.equal(viewLogin.status, 200);
    viewerCsrf = viewLogin.body.csrfToken;
    const tracker = (await admin.get('/api/tracker')).body;
    departments = tracker.departments;
    owner = tracker.owners[0];
  });
  after(async () => { await db?.close(); });

  test('preserves all 11 reference tasks, departments and original statuses', async () => {
    // A viewer who isn't linked to a person has no tasks of their own, so sees none.
    assert.deepEqual((await viewer.get('/api/tracker')).body.tasks, []);
    const response = await admin.get('/api/tracker');
    assert.equal(response.status, 200);
    assert.equal(response.body.tasks.length, 11);
    assert.equal(response.body.tasks.filter((task) => task.status === 'Done').length, 1);
    assert.deepEqual(response.body.departments.map((item) => item.name), ['HR', 'IT', 'Admin']);
    assert.equal(response.body.tasks.find((task) => task.id === 't04').title, 'Attendance management');
    assert.ok(response.body.tasks.every((task) => task.owner === 'Shashi'));
    assert.match(response.body.today, /^\d{4}-\d{2}-\d{2}$/);
  });

  test('requires authentication and protects every admin endpoint from viewers', async () => {
    assert.equal((await request(app).get('/api/tracker')).status, 401);
    assert.equal((await request(app).get('/api/reports/csv')).status, 401);
    assert.equal((await request(app).get('/api/reports/pdf')).status, 401);
    for (const [method, path, body] of [
      ['post', '/api/tasks', {}], ['patch', '/api/tasks/t01', { status: 'Blocked', version: 1 }], ['delete', '/api/tasks/t01', { version: 1 }],
      ['post', '/api/departments', { name: 'Finance' }], ['delete', `/api/departments/${departments[0].id}`, {}],
      ['post', '/api/owners', { name: 'Ravi' }], ['delete', `/api/owners/${owner.id}`, {}],
      ['post', '/api/users', {}], ['patch', '/api/users/unknown', {}], ['post', '/api/users/unknown/password', {}],
    ]) assert.equal((await write(viewer, method, path, viewerCsrf, body)).status, 403, `${method} ${path}`);
    assert.equal((await viewer.get('/api/users')).status, 403);
    // Everyone has an activity log, limited to their own work: a viewer with no tasks sees none of anyone else's.
    const viewerLog = await viewer.get('/api/audit');
    assert.equal(viewerLog.status, 200);
    assert.ok(viewerLog.body.entries.every((entry) => entry.entityType !== 'task'));
  });

  test('uses HttpOnly session cookies, hashed passwords and hashed session tokens', async () => {
    const response = await request(app).post('/api/auth/login').send({ company: 'fabriq', email: 'HR@EXAMPLE.COM', password: adminPassword });
    assert.equal(response.status, 200);
    assert.match(response.headers['set-cookie'][0], /HttpOnly/);
    assert.match(response.headers['set-cookie'][0], /SameSite=Lax/);
    assert.equal(response.body.user.password_hash, undefined);
    const user = await db.prepare('SELECT * FROM users WHERE email=?').get('hr@example.com');
    assert.match(user.password_hash, /^scrypt:/);
    assert.ok(!user.password_hash.includes(adminPassword));
    const rawToken = response.headers['set-cookie'][0].match(/fabriq_session=([^;]+)/)[1];
    assert.equal(await db.prepare('SELECT * FROM sessions WHERE token_hash=?').get(rawToken), undefined);
  });

  test('rejects cross-site writes, missing CSRF verification and invalid login credentials', async () => {
    assert.equal((await admin.patch('/api/tasks/t01').send({ version: 1, status: 'Blocked' })).status, 403);
    assert.equal((await admin.patch('/api/tasks/t01').set('Origin', 'https://attacker.example').set('X-CSRF-Token', adminCsrf).send({ version: 1, status: 'Blocked' })).status, 403);
    assert.equal((await request(app).post('/api/auth/login').send({ company: 'fabriq', email: 'hr@example.com', password: 'incorrect' })).status, 401);
    assert.equal((await request(app).post('/api/auth/login').set('Content-Type', 'text/plain').send('hello')).status, 415);
    assert.equal((await request(app).post('/api/auth/login').set('Content-Type', 'application/json').send('{broken')).status, 400);
  });

  test('creates, updates and deletes shared tasks with audit records and no stale overwrites', async () => {
    const draft = { title: 'Shared task test', departmentId: departments[0].id, workstream: 'Test workstream', status: 'Not started', priority: 'High', ownerId: owner.id, assigned: '2026-09-30', due: '2026-10-05', notes: 'Waiting for vendor proposal' };
    const created = await write(admin, 'post', '/api/tasks', adminCsrf, draft);
    assert.equal(created.status, 201);
    const task = created.body.task;
    assert.equal(task.version, 1);
    assert.equal((await admin.get('/api/tracker')).body.tasks.find((item) => item.id === task.id).notes, draft.notes);
    const changed = await write(admin, 'patch', `/api/tasks/${task.id}`, adminCsrf, { version: 1, status: 'In progress' });
    assert.equal(changed.status, 200);
    assert.equal(changed.body.task.version, 2);
    assert.equal((await write(admin, 'patch', `/api/tasks/${task.id}`, adminCsrf, { version: 1, notes: 'Stale notes' })).status, 409);
    assert.equal((await write(admin, 'delete', `/api/tasks/${task.id}`, adminCsrf, { version: 1 })).status, 409);
    const current = (await admin.get('/api/tracker')).body.tasks.find((item) => item.id === task.id);
    assert.equal(current.notes, draft.notes);
    assert.equal(current.status, 'In progress');
    const concurrent = await Promise.all([
      write(admin, 'patch', `/api/tasks/${task.id}`, adminCsrf, { version: 2, status: 'Done' }),
      write(admin, 'patch', `/api/tasks/${task.id}`, adminCsrf, { version: 2, status: 'Blocked' }),
    ]);
    assert.deepEqual(concurrent.map((response) => response.status).sort(), [200, 409]);
    assert.equal((await write(admin, 'delete', `/api/tasks/${task.id}`, adminCsrf, { version: 3 })).status, 204);
    assert.ok(!(await admin.get('/api/tracker')).body.tasks.some((item) => item.id === task.id));
    const log = (await admin.get('/api/audit')).body.entries.filter((entry) => entry.entityName === draft.title);
    assert.deepEqual(log.map((entry) => entry.action), ['deleted', 'updated', 'updated', 'created']);
    assert.equal(log[1].before.version, 2);
    assert.equal(log[1].after.version, 3);
  });

  test('records who assigned a task and updates it only when the assignee changes', async () => {
    const id = randomUUID();
    await db.prepare(`INSERT INTO users (id,name,email,password_hash,role,must_change_password,created_at,updated_at)
      VALUES (?,?,?,?,'admin',0,?,?)`).run(id, 'Second Admin', 'second@example.com', await hashPassword(viewerPassword), now(), now());
    const second = request.agent(app);
    const secondCsrf = (await second.post('/api/auth/login').send({ company: 'fabriq', email: 'second@example.com', password: viewerPassword })).body.csrfToken;
    const meera = (await write(admin, 'post', '/api/owners', adminCsrf, { name: 'Meera' })).body.item;
    const draft = { title: 'Assignment trail', departmentId: departments[0].id, workstream: 'Tests', status: 'Not started', priority: 'Medium', ownerId: '', assigned: '', due: '', notes: '' };
    const unassigned = (await write(admin, 'post', '/api/tasks', adminCsrf, draft)).body.task;
    assert.equal(unassigned.assignedBy, '');
    const assigned = (await write(admin, 'patch', `/api/tasks/${unassigned.id}`, adminCsrf, { version: 1, ownerId: owner.id })).body.task;
    assert.equal(assigned.owner, owner.name);
    assert.equal(assigned.assignedBy, 'HR Admin');
    const edited = (await write(second, 'patch', `/api/tasks/${assigned.id}`, secondCsrf, { version: 2, notes: 'Only notes changed' })).body.task;
    assert.equal(edited.assignedBy, 'HR Admin');
    assert.equal(edited.updatedBy, 'Second Admin');
    const moved = (await write(second, 'patch', `/api/tasks/${edited.id}`, secondCsrf, { version: 3, ownerId: meera.id })).body.task;
    assert.equal(moved.owner, 'Meera');
    assert.equal(moved.assignedBy, 'Second Admin');
    assert.equal((await admin.get('/api/tracker')).body.tasks.find((task) => task.id === moved.id).assignedBy, 'Second Admin');
    const csv = (await admin.get('/api/reports/csv')).text;
    assert.match(csv, /"Assigned to","Assigned by","Assigned on"/);
    assert.match(csv, /"Assignment trail","Not started","Medium","Meera","Second Admin"/);
    const cleared = (await write(admin, 'patch', `/api/tasks/${moved.id}`, adminCsrf, { version: 4, ownerId: '' })).body.task;
    assert.equal(cleared.assignedBy, '');
    const created = (await write(admin, 'post', '/api/tasks', adminCsrf, { ...draft, ownerId: owner.id })).body.task;
    assert.equal(created.assignedBy, 'HR Admin');
    for (const task of [cleared, created]) assert.equal((await write(admin, 'delete', `/api/tasks/${task.id}`, adminCsrf, { version: task.version })).status, 204);
    assert.equal((await write(admin, 'delete', `/api/owners/${meera.id}`, adminCsrf)).status, 204);
    await db.prepare('DELETE FROM sessions WHERE user_id=?').run(id);
    await db.prepare('UPDATE users SET active=0 WHERE id=?').run(id);
  });

  test('archives tasks out of the active list, reports and edits, then restores them', async () => {
    const draft = { title: 'No longer relevant task', departmentId: departments[0].id, workstream: 'Archive tests', status: 'In progress', priority: 'Low', ownerId: owner.id, assigned: '', due: '2026-01-01', notes: 'Superseded' };
    const task = (await write(admin, 'post', '/api/tasks', adminCsrf, draft)).body.task;
    assert.equal(task.archivedAt, '');
    assert.equal((await write(viewer, 'post', `/api/tasks/${task.id}/archive`, viewerCsrf, { version: 1 })).status, 403);
    assert.equal((await write(admin, 'post', `/api/tasks/${task.id}/archive`, adminCsrf, { version: 2 })).status, 409);
    assert.equal((await write(admin, 'post', `/api/tasks/${task.id}/archive`, adminCsrf, {})).status, 400);
    assert.equal((await write(admin, 'post', `/api/tasks/missing/archive`, adminCsrf, { version: 1 })).status, 404);
    const archived = await write(admin, 'post', `/api/tasks/${task.id}/archive`, adminCsrf, { version: 1 });
    assert.equal(archived.status, 200);
    assert.ok(archived.body.task.archivedAt);
    assert.equal(archived.body.task.archivedBy, 'HR Admin');
    assert.equal(archived.body.task.version, 2);
    assert.equal((await write(admin, 'post', `/api/tasks/${task.id}/archive`, adminCsrf, { version: 2 })).status, 409);
    const blocked = await write(admin, 'patch', `/api/tasks/${task.id}`, adminCsrf, { version: 2, status: 'Done' });
    assert.equal(blocked.status, 409);
    assert.match(blocked.body.error, /archived/);
    // Archived tasks stay in the system and still protect the items they reference.
    assert.ok((await admin.get('/api/tracker')).body.tasks.find((item) => item.id === task.id).archivedAt);
    assert.ok(!(await admin.get('/api/reports/csv')).text.includes(draft.title));
    const restored = await write(admin, 'post', `/api/tasks/${task.id}/restore`, adminCsrf, { version: 2 });
    assert.equal(restored.status, 200);
    assert.equal(restored.body.task.archivedAt, '');
    assert.equal(restored.body.task.archivedBy, '');
    assert.equal(restored.body.task.status, 'In progress');
    assert.equal((await write(admin, 'post', `/api/tasks/${task.id}/restore`, adminCsrf, { version: 3 })).status, 409);
    assert.match((await admin.get('/api/reports/csv')).text, /No longer relevant task/);
    assert.equal((await write(admin, 'post', `/api/tasks/${task.id}/archive`, adminCsrf, { version: 3 })).status, 200);
    assert.equal((await write(admin, 'delete', `/api/tasks/${task.id}`, adminCsrf, { version: 4 })).status, 204);
    const log = (await admin.get('/api/audit')).body.entries.filter((entry) => entry.entityName === draft.title);
    assert.deepEqual(log.map((entry) => entry.action), ['deleted', 'archived', 'restored', 'archived', 'created']);
  });

  test('validates dates, fields, enum values, references and body size', async () => {
    const task = { title: 'Validation test', departmentId: departments[0].id, workstream: 'Tests', status: 'Not started', priority: 'Medium', ownerId: '', assigned: '', due: '', notes: '' };
    for (const patch of [{ title: '   ' }, { due: '2026-02-30' }, { due: '2026-99-01' }, { due: 'not-a-date' }, { assigned: '2026-10-05', due: '2026-10-01' }, { status: 'Surprise' }, { priority: 'Critical' }, { departmentId: randomUUID() }, { ownerId: randomUUID() }, { notes: 'x'.repeat(10001) }, { role: 'admin' }]) {
      const response = await write(admin, 'post', '/api/tasks', adminCsrf, { ...task, ...patch });
      assert.equal(response.status, 400, JSON.stringify(patch).slice(0, 180));
    }
    assert.equal((await write(admin, 'patch', '/api/tasks/t01', adminCsrf, { status: 'Done' })).status, 400);
    assert.equal((await write(admin, 'post', '/api/tasks', adminCsrf, { ...task, notes: 'x'.repeat(70000) })).status, 413);
    assert.equal((await write(admin, 'patch', '/api/tasks/missing', adminCsrf, { status: 'Done', version: 1 })).status, 404);
  });

  test('manages departments and owners, rejects duplicates and protects referenced items', async () => {
    const created = await write(admin, 'post', '/api/departments', adminCsrf, { name: 'Finance' });
    assert.equal(created.status, 201);
    assert.equal((await write(admin, 'post', '/api/departments', adminCsrf, { name: 'finance' })).status, 409);
    assert.equal((await write(admin, 'delete', `/api/departments/${departments[0].id}`, adminCsrf)).status, 409);
    assert.equal((await write(admin, 'delete', `/api/owners/${owner.id}`, adminCsrf)).status, 409);
    assert.equal((await write(admin, 'delete', `/api/departments/${created.body.item.id}`, adminCsrf)).status, 204);
    const newOwner = await write(admin, 'post', '/api/owners', adminCsrf, { name: 'Ravi' });
    assert.equal(newOwner.status, 201);
    assert.equal((await write(admin, 'delete', `/api/owners/${newOwner.body.item.id}`, adminCsrf)).status, 204);
  });

  test('admin-created accounts must change temporary passwords and role changes revoke sessions', async () => {
    const created = await write(admin, 'post', '/api/users', adminCsrf, { name: 'Test colleague', email: 'colleague@example.com', role: 'viewer', password: initialPassword });
    assert.equal(created.status, 201);
    assert.equal(created.body.user.password_hash, undefined);
    const colleague = request.agent(app);
    const login = await colleague.post('/api/auth/login').send({ company: 'fabriq', email: 'colleague@example.com', password: initialPassword });
    assert.equal(login.status, 200);
    assert.equal((await colleague.get('/api/tracker')).status, 403);
    assert.equal((await write(colleague, 'post', '/api/auth/password', login.body.csrfToken, { currentPassword: initialPassword, newPassword: 'short' })).status, 400);
    const changed = await write(colleague, 'post', '/api/auth/password', login.body.csrfToken, { currentPassword: initialPassword, newPassword: 'My colleague password 2026!' });
    assert.equal(changed.status, 200);
    assert.equal((await colleague.get('/api/tracker')).status, 200);
    assert.equal((await write(admin, 'patch', `/api/users/${created.body.user.id}`, adminCsrf, { role: 'admin' })).status, 200);
    assert.equal((await colleague.get('/api/tracker')).status, 401);
    const adminUser = (await admin.get('/api/auth/me')).body.user;
    assert.equal((await write(admin, 'patch', `/api/users/${adminUser.id}`, adminCsrf, { active: false })).status, 400);
    assert.equal((await write(admin, 'patch', `/api/users/${adminUser.id}`, adminCsrf, { role: 'viewer' })).status, 400);
    assert.equal((await write(admin, 'post', '/api/users', adminCsrf, { name: 'Duplicate', email: 'COLLEAGUE@example.com', role: 'viewer', password: initialPassword })).status, 409);
    assert.equal((await write(admin, 'patch', `/api/users/${created.body.user.id}`, adminCsrf, { active: false })).status, 200);
    assert.equal((await colleague.post('/api/auth/login').send({ company: 'fabriq', email: 'colleague@example.com', password: 'My colleague password 2026!' })).status, 401);
  });

  test('password resets revoke existing sessions and force another password change', async () => {
    const colleague = request.agent(app);
    const login = await colleague.post('/api/auth/login').send({ company: 'fabriq', email: 'viewer@example.com', password: viewerPassword });
    assert.equal(login.status, 200);
    assert.equal((await write(admin, 'post', `/api/users/${login.body.user.id}/password`, adminCsrf, { password: 'Reset viewer password 2026!' })).status, 204);
    assert.equal((await colleague.get('/api/tracker')).status, 401);
    const resetLogin = await colleague.post('/api/auth/login').send({ company: 'fabriq', email: 'viewer@example.com', password: 'Reset viewer password 2026!' });
    assert.equal(resetLogin.status, 200);
    assert.equal(resetLogin.body.user.mustChangePassword, true);
    const restored = await write(colleague, 'post', '/api/auth/password', resetLogin.body.csrfToken, { currentPassword: 'Reset viewer password 2026!', newPassword: viewerPassword });
    assert.equal(restored.status, 200);
    viewer = colleague; viewerCsrf = restored.body.csrfToken;
    const log = await admin.get('/api/audit');
    assert.ok(!JSON.stringify(log.body).includes('Reset viewer password 2026!'));
    assert.ok(!JSON.stringify(log.body).includes('scrypt:'));
  });

  test('only HR downloads CSV/PDF reports, with department scope and all notes', async () => {
    for (const format of ['csv', 'pdf']) assert.equal((await viewer.get(`/api/reports/${format}`)).status, 403);
    const csv = await admin.get('/api/reports/csv');
    assert.equal(csv.status, 200);
    assert.match(csv.headers['content-type'], /text\/csv/);
    assert.match(csv.text, /Attendance management/);
    assert.match(csv.text, /No status in the original sheet/);
    const scoped = await admin.get(`/api/reports/csv?departmentId=${departments[0].id}`);
    assert.match(scoped.text, /Attendance management/);
    assert.ok(!scoped.text.includes('Parking slots'));
    const pdf = await admin.get('/api/reports/pdf').buffer(true).parse((res, cb) => { const chunks = []; res.on('data', (chunk) => chunks.push(chunk)); res.on('end', () => cb(null, Buffer.concat(chunks))); });
    assert.equal(pdf.status, 200);
    assert.match(pdf.headers['content-type'], /application\/pdf/);
    assert.equal(pdf.body.subarray(0, 5).toString(), '%PDF-');
    assert.match(pdf.body.toString(), /fabrIQ Setup Status Report/);
    assert.match(pdf.body.toString(), /Attendance management/);
    assert.equal((await admin.get('/api/reports/csv?departmentId=unknown')).status, 400);
  });

  test('logout revokes the database session', async () => {
    const agent = request.agent(app);
    const login = await agent.post('/api/auth/login').send({ company: 'fabriq', email: 'viewer@example.com', password: viewerPassword });
    assert.equal((await write(agent, 'post', '/api/auth/logout', login.body.csrfToken)).status, 204);
    assert.equal((await agent.get('/api/tracker')).status, 401);
  });

  test('login rate limits are shared between app instances', async () => {
    await db.prepare('DELETE FROM rate_limits').run();
    const secondApp = await createApp(db, config);
    for (let i = 0; i < 20; i++) {
      const response = await request(i % 2 ? app : secondApp).post('/api/auth/login').send({ company: 'fabriq', email: 'missing@example.com', password: 'wrong' });
      assert.equal(response.status, 401);
    }
    assert.equal((await request(secondApp).post('/api/auth/login').send({ company: 'fabriq', email: 'missing@example.com', password: 'wrong' })).status, 429);
    // Colleagues on the same network aren't locked out by someone else's mistakes.
    assert.equal((await request(secondApp).post('/api/auth/login').send({ company: 'fabriq', email: 'hr@example.com', password: adminPassword })).status, 200);
    await db.prepare('DELETE FROM rate_limits').run();
  });
});

test('production requires HTTPS and a real shared PostgreSQL connection', async () => {
  assert.throws(() => readConfig({ NODE_ENV: 'production' }), /APP_ORIGIN/);
  assert.throws(() => readConfig({ NODE_ENV: 'production', APP_ORIGIN: 'http://example.com' }), /HTTPS/);
  assert.throws(() => readConfig({ NODE_ENV: 'production', APP_ORIGIN: 'https://example.com/path' }), /without a path/);
  await assert.rejects(() => openDatabase({ production: true }), /DATABASE_URL/);
});
