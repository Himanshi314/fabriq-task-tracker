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
const config = { production: false, appOrigin: 'http://localhost:5173', timezone: 'Asia/Kolkata', trustProxy: 0 };
let db, app, admin, viewer, adminCsrf, viewerCsrf, departments, owner;
const write = (agent, method, path, token, body = {}) => agent[method](path).set('Origin', config.appOrigin).set('X-CSRF-Token', token).send(body);

describe('Shared task tracker API', { concurrency: false }, () => {
  before(async () => {
    db = await openTestDatabase({ seedTasks: true });
    await bootstrapAdmin(db, { name: 'HR Admin', email: 'hr@example.com', password: initialPassword });
    app = await createApp(db, config);
    admin = request.agent(app);
    const login = await admin.post('/api/auth/login').send({ email: 'hr@example.com', password: initialPassword });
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
    const viewLogin = await viewer.post('/api/auth/login').send({ email: 'viewer@example.com', password: viewerPassword });
    assert.equal(viewLogin.status, 200);
    viewerCsrf = viewLogin.body.csrfToken;
    const tracker = (await admin.get('/api/tracker')).body;
    departments = tracker.departments;
    owner = tracker.owners[0];
  });
  after(async () => { await db?.close(); });

  test('preserves all 11 reference tasks, departments and original statuses', async () => {
    const response = await viewer.get('/api/tracker');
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
    assert.equal((await viewer.get('/api/audit')).status, 403);
  });

  test('uses HttpOnly session cookies, hashed passwords and hashed session tokens', async () => {
    const response = await request(app).post('/api/auth/login').send({ email: 'HR@EXAMPLE.COM', password: adminPassword });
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
    assert.equal((await request(app).post('/api/auth/login').send({ email: 'hr@example.com', password: 'incorrect' })).status, 401);
    assert.equal((await request(app).post('/api/auth/login').set('Content-Type', 'text/plain').send('hello')).status, 415);
    assert.equal((await request(app).post('/api/auth/login').set('Content-Type', 'application/json').send('{broken')).status, 400);
  });

  test('creates, updates and deletes shared tasks with audit records and no stale overwrites', async () => {
    const draft = { title: 'Shared task test', departmentId: departments[0].id, workstream: 'Test workstream', status: 'Not started', priority: 'High', ownerId: owner.id, assigned: '2026-09-30', due: '2026-10-05', notes: 'Waiting for vendor proposal' };
    const created = await write(admin, 'post', '/api/tasks', adminCsrf, draft);
    assert.equal(created.status, 201);
    const task = created.body.task;
    assert.equal(task.version, 1);
    assert.equal((await viewer.get('/api/tracker')).body.tasks.find((item) => item.id === task.id).notes, draft.notes);
    const changed = await write(admin, 'patch', `/api/tasks/${task.id}`, adminCsrf, { version: 1, status: 'In progress' });
    assert.equal(changed.status, 200);
    assert.equal(changed.body.task.version, 2);
    assert.equal((await write(admin, 'patch', `/api/tasks/${task.id}`, adminCsrf, { version: 1, notes: 'Stale notes' })).status, 409);
    assert.equal((await write(admin, 'delete', `/api/tasks/${task.id}`, adminCsrf, { version: 1 })).status, 409);
    const current = (await viewer.get('/api/tracker')).body.tasks.find((item) => item.id === task.id);
    assert.equal(current.notes, draft.notes);
    assert.equal(current.status, 'In progress');
    const concurrent = await Promise.all([
      write(admin, 'patch', `/api/tasks/${task.id}`, adminCsrf, { version: 2, status: 'Done' }),
      write(admin, 'patch', `/api/tasks/${task.id}`, adminCsrf, { version: 2, status: 'Blocked' }),
    ]);
    assert.deepEqual(concurrent.map((response) => response.status).sort(), [200, 409]);
    assert.equal((await write(admin, 'delete', `/api/tasks/${task.id}`, adminCsrf, { version: 3 })).status, 204);
    assert.ok(!(await viewer.get('/api/tracker')).body.tasks.some((item) => item.id === task.id));
    const log = (await admin.get('/api/audit')).body.entries.filter((entry) => entry.entityName === draft.title);
    assert.deepEqual(log.map((entry) => entry.action), ['deleted', 'updated', 'updated', 'created']);
    assert.equal(log[1].before.version, 2);
    assert.equal(log[1].after.version, 3);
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
    const login = await colleague.post('/api/auth/login').send({ email: 'colleague@example.com', password: initialPassword });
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
    assert.equal((await colleague.post('/api/auth/login').send({ email: 'colleague@example.com', password: 'My colleague password 2026!' })).status, 401);
  });

  test('password resets revoke existing sessions and force another password change', async () => {
    const colleague = request.agent(app);
    const login = await colleague.post('/api/auth/login').send({ email: 'viewer@example.com', password: viewerPassword });
    assert.equal(login.status, 200);
    assert.equal((await write(admin, 'post', `/api/users/${login.body.user.id}/password`, adminCsrf, { password: 'Reset viewer password 2026!' })).status, 204);
    assert.equal((await colleague.get('/api/tracker')).status, 401);
    const resetLogin = await colleague.post('/api/auth/login').send({ email: 'viewer@example.com', password: 'Reset viewer password 2026!' });
    assert.equal(resetLogin.status, 200);
    assert.equal(resetLogin.body.user.mustChangePassword, true);
    const restored = await write(colleague, 'post', '/api/auth/password', resetLogin.body.csrfToken, { currentPassword: 'Reset viewer password 2026!', newPassword: viewerPassword });
    assert.equal(restored.status, 200);
    viewer = colleague; viewerCsrf = restored.body.csrfToken;
    const log = await admin.get('/api/audit');
    assert.ok(!JSON.stringify(log.body).includes('Reset viewer password 2026!'));
    assert.ok(!JSON.stringify(log.body).includes('scrypt:'));
  });

  test('viewers can download CSV/PDF reports with department scope and all notes', async () => {
    const csv = await viewer.get('/api/reports/csv');
    assert.equal(csv.status, 200);
    assert.match(csv.headers['content-type'], /text\/csv/);
    assert.match(csv.text, /Attendance management/);
    assert.match(csv.text, /No status in the original sheet/);
    const scoped = await viewer.get(`/api/reports/csv?departmentId=${departments[0].id}`);
    assert.match(scoped.text, /Attendance management/);
    assert.ok(!scoped.text.includes('Parking slots'));
    const pdf = await viewer.get('/api/reports/pdf').buffer(true).parse((res, cb) => { const chunks = []; res.on('data', (chunk) => chunks.push(chunk)); res.on('end', () => cb(null, Buffer.concat(chunks))); });
    assert.equal(pdf.status, 200);
    assert.match(pdf.headers['content-type'], /application\/pdf/);
    assert.equal(pdf.body.subarray(0, 5).toString(), '%PDF-');
    assert.match(pdf.body.toString(), /fabrIQ Setup Status Report/);
    assert.match(pdf.body.toString(), /Attendance management/);
    assert.equal((await viewer.get('/api/reports/csv?departmentId=unknown')).status, 400);
  });

  test('logout revokes the database session', async () => {
    const agent = request.agent(app);
    const login = await agent.post('/api/auth/login').send({ email: 'viewer@example.com', password: viewerPassword });
    assert.equal((await write(agent, 'post', '/api/auth/logout', login.body.csrfToken)).status, 204);
    assert.equal((await agent.get('/api/tracker')).status, 401);
  });

  test('login rate limits are shared between app instances', async () => {
    await db.prepare('DELETE FROM rate_limits').run();
    const secondApp = await createApp(db, config);
    for (let i = 0; i < 20; i++) {
      const response = await request(i % 2 ? app : secondApp).post('/api/auth/login').send({ email: 'missing@example.com', password: 'wrong' });
      assert.equal(response.status, 401);
    }
    assert.equal((await request(secondApp).post('/api/auth/login').send({ email: 'hr@example.com', password: adminPassword })).status, 429);
    await db.prepare('DELETE FROM rate_limits').run();
  });
});

test('production requires HTTPS and a real shared PostgreSQL connection', async () => {
  assert.throws(() => readConfig({ NODE_ENV: 'production' }), /APP_ORIGIN/);
  assert.throws(() => readConfig({ NODE_ENV: 'production', APP_ORIGIN: 'http://example.com' }), /HTTPS/);
  assert.throws(() => readConfig({ NODE_ENV: 'production', APP_ORIGIN: 'https://example.com/path' }), /without a path/);
  await assert.rejects(() => openDatabase({ production: true }), /DATABASE_URL/);
});
