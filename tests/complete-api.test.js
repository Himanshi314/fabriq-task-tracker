import { after, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { openTestDatabase } from './helpers.js';
import { createApp } from '../server/app.js';
import { now, transaction } from '../server/database.js';
import { hashPassword, sessionHash } from '../server/security.js';
import { RateLimitStore } from '../server/rate-limit-store.js';
import { readConfig } from '../server/config.js';
import { STATUSES, PRIORITIES } from '../shared/constants.js';

// Written when HR admins created every task; the Super Admin rule itself is tested in tests/super-admin.test.js.
const config = { production: false, appOrigin: 'http://localhost:5173', timezone: 'Asia/Kolkata', trustProxy: 0, superAdminTasks: true };
const password = 'Complete QA original password 7!';
let db, app, server, admin, viewer, csrf, viewerCsrf, adminId, viewerId, hash, dept, owner;
const write = (agent, method, endpoint, token, body = {}) => agent[method](`/api${endpoint}`).set('Origin', config.appOrigin).set('X-CSRF-Token', token).send(body);
const taskBody = (patch = {}) => ({ title: 'Full simulation task', departmentId: dept, workstream: 'QA workstream', status: 'Not started', priority: 'Medium', ownerId: owner, assigned: '', due: '', notes: '', ...patch });
async function makeUser(name, role = 'viewer', mustChange = false) {
  const id = randomUUID();
  const email = `${id}@example.com`;
  await db.prepare(`INSERT INTO users (id,name,email,password_hash,role,must_change_password,created_at,updated_at)
    VALUES (?,?,?,?,?,?,?,?)`).run(id, name, email, hash, role, Number(mustChange), now(), now());
  return { id, email };
}
async function login(email, secret = password) {
  const agent = request.agent(server);
  const response = await agent.post('/api/auth/login').send({ company: 'fabriq', email, password: secret });
  assert.equal(response.status, 200);
  return { agent, csrf: response.body.csrfToken, cookie: response.headers['set-cookie'][0].split(';')[0] };
}

describe('Complete local API simulation', { concurrency: false }, () => {
  before(async () => {
    db = await openTestDatabase({ seedTasks: false });
    hash = await hashPassword(password);
    const a = await makeUser('QA Admin', 'admin'); adminId = a.id;
    const v = await makeUser('QA Viewer'); viewerId = v.id;
    dept = (await db.prepare('SELECT id FROM departments ORDER BY sort_order').get()).id;
    owner = (await db.prepare('SELECT id FROM owners').get()).id;
    app = await createApp(db, config);
    server = await new Promise((resolve) => { const listening = app.listen(0, '127.0.0.1', () => resolve(listening)); });
  });
  beforeEach(async () => {
    await transaction(db, async () => {
      await db.exec('DELETE FROM tasks; DELETE FROM audit_log; DELETE FROM sessions; DELETE FROM rate_limits;');
      await db.prepare("UPDATE users SET password_hash=?,active=1,must_change_password=0,role='admin' WHERE id=?").run(hash, adminId);
      await db.prepare("UPDATE users SET password_hash=?,active=1,must_change_password=0,role='viewer' WHERE id=?").run(hash, viewerId);
    });
    const a = await login(`${adminId}@example.com`); admin = a.agent; csrf = a.csrf;
    const v = await login(`${viewerId}@example.com`); viewer = v.agent; viewerCsrf = v.csrf;
  });
  after(async () => {
    if (server) await new Promise((resolve) => server.close(resolve));
    await db?.close();
  });

  test('health is public, private data is uncached, and unknown API routes return JSON', async () => {
    assert.deepEqual((await request(app).get('/api/health')).body, { status: 'ok' });
    for (const endpoint of ['/tracker', '/users', '/audit', '/auth/me', '/reports/csv', '/reports/pdf']) {
      const result = await admin.get(`/api${endpoint}`);
      assert.equal(result.status, 200, endpoint);
      assert.equal(result.headers['cache-control'], 'no-store');
      assert.equal(result.headers['x-content-type-options'], 'nosniff');
      assert.equal(result.headers['x-powered-by'], undefined);
    }
    const missing = await admin.get('/api/unknown-endpoint');
    assert.equal(missing.status, 404); assert.match(missing.headers['content-type'], /json/);
    assert.equal((await admin.head('/api/tracker')).status, 200);
  });

  test('invalid authentication fields, forged cookies and SQL-like credentials are rejected', async () => {
    for (const body of [{}, { email: 'not-email', password }, { email: `${adminId}@example.com`, password: '' }, { email: `${adminId}@example.com`, password: 'x'.repeat(129) }, { email: `${adminId}@example.com`, password, role: 'admin' }]) {
      assert.equal((await request(app).post('/api/auth/login').send(body)).status, 400);
    }
    assert.ok([400, 401].includes((await request(app).post('/api/auth/login').send({ company: 'fabriq', email: "'OR'1'='1@example.com", password })).status));
    for (const token of ['garbage', 'a'.repeat(63), 'a'.repeat(64), 'A'.repeat(64), 'a'.repeat(65)]) {
      assert.equal((await request(app).get('/api/tracker').set('Cookie', `fabriq_session=${token}`)).status, 401);
    }
  });

  test('session expiry, wrong CSRF and localhost aliases behave correctly', async () => {
    const signedIn = await login(`${adminId}@example.com`);
    const raw = signedIn.cookie.split('=')[1];
    await db.prepare('UPDATE sessions SET expires_at=? WHERE token_hash=?').run('2000-01-01T00:00:00.000Z', sessionHash(raw));
    assert.equal((await signedIn.agent.get('/api/auth/me')).status, 401);
    assert.equal((await write(admin, 'post', '/tasks', 'wrong-token', taskBody())).status, 403);
    assert.equal((await admin.post('/api/tasks').set('Origin', 'http://127.0.0.1:5173').set('X-CSRF-Token', csrf).send(taskBody())).status, 201);
    assert.equal((await admin.post('/api/tasks').set('Sec-Fetch-Site', 'cross-site').set('X-CSRF-Token', csrf).send(taskBody())).status, 403);
    assert.equal((await admin.post('/api/auth/logout').set('X-CSRF-Token', 'wrong').send({})).status, 403);
    assert.equal((await admin.get('/api/tracker')).status, 200);
  });

  test('temporary accounts cannot access data or reports until their password is changed', async () => {
    const user = await makeUser('Temporary administrator', 'admin', true);
    const temporary = await login(user.email);
    for (const endpoint of ['/tracker', '/users', '/audit', '/reports/csv', '/reports/pdf']) {
      const response = await temporary.agent.get(`/api${endpoint}`);
      assert.equal(response.status, 403, endpoint); assert.equal(response.body.code, 'PASSWORD_CHANGE_REQUIRED');
    }
    assert.equal((await write(temporary.agent, 'post', '/tasks', temporary.csrf, taskBody())).status, 403);
    assert.equal((await write(temporary.agent, 'post', '/auth/logout', temporary.csrf)).status, 204);
  });

  test('changing a password validates the old password and revokes other sessions', async () => {
    const other = await login(`${adminId}@example.com`);
    for (const [body, status] of [
      [{ currentPassword: 'Wrong current password!', newPassword: 'New valid password phrase 7!' }, 400],
      [{ currentPassword: password, newPassword: password }, 400],
      [{ currentPassword: password, newPassword: 'short' }, 400],
      [{ currentPassword: password, newPassword: 'x'.repeat(129) }, 400],
    ]) assert.equal((await write(admin, 'post', '/auth/password', csrf, body)).status, status);
    assert.equal((await admin.get('/api/tracker')).status, 200);
    const changed = await write(admin, 'post', '/auth/password', csrf, { currentPassword: password, newPassword: 'Changed QA password phrase 7!' });
    assert.equal(changed.status, 200); assert.notEqual(changed.body.csrfToken, csrf);
    assert.equal((await other.agent.get('/api/tracker')).status, 401);
    assert.equal((await write(admin, 'post', '/tasks', csrf, taskBody())).status, 403);
    assert.equal((await write(admin, 'post', '/tasks', changed.body.csrfToken, taskBody())).status, 201);
    assert.equal((await request(app).post('/api/auth/login').send({ company: 'fabriq', email: `${adminId}@example.com`, password })).status, 401);
  });

  test('viewers can change their own password and still cannot manage the workspace', async () => {
    const changed = await write(viewer, 'post', '/auth/password', viewerCsrf, { currentPassword: password, newPassword: 'Viewer changed password phrase 7!' });
    assert.equal(changed.status, 200);
    assert.equal((await viewer.get('/api/tracker')).status, 200);
    assert.equal((await write(viewer, 'post', '/users', changed.body.csrfToken, {})).status, 403);
    assert.equal((await write(viewer, 'patch', `/users/${viewerId}`, changed.body.csrfToken, { role: 'admin' })).status, 403);
  });

  test('all statuses and priorities round-trip alongside blank fields and Unicode notes', async () => {
    // "Dependent on others" only comes from adding who a task waits on (see the dependencies tests).
    for (const status of STATUSES.filter((value) => value !== 'Dependent on others')) for (const priority of PRIORITIES) {
      const body = taskBody({ title: `${status}/${priority} task`, status, priority, ownerId: '', assigned: status === 'Done' ? '2026-01-05' : '', due: status === 'Done' ? '2026-01-09' : '', notes: 'Shashi’s next step\nनमस्ते — café 👋' });
      const created = await write(admin, 'post', '/tasks', csrf, body);
      assert.equal(created.status, 201);
      for (const [key, value] of Object.entries(body)) assert.equal(created.body.task[key], value, key);
    }
    const tasks = (await admin.get('/api/tracker')).body.tasks;
    assert.equal(tasks.length, 12);
    assert.ok(tasks.every((task) => task.owner === '' && task.version === 1 && task.updatedBy === 'QA Admin'));
    const csv = await admin.get('/api/reports/csv');
    assert.match(csv.text, /नमस्ते/); assert.match(csv.text, /café/); assert.match(csv.text, /👋/);
  });

  test('every editable task field saves, optional fields clear, and failed writes leave no changes', async () => {
    const made = await write(admin, 'post', '/tasks', csrf, taskBody({ assigned: '2026-09-30', due: '2026-10-05', notes: 'Before' }));
    const task = made.body.task;
    const departments = (await admin.get('/api/tracker')).body.departments;
    const patch = taskBody({ title: 'Renamed task', departmentId: departments[1].id, workstream: 'Renamed workstream', status: 'Blocked', priority: 'Low', ownerId: '', assigned: '', due: '', notes: '' });
    const changed = await write(admin, 'patch', `/tasks/${task.id}`, csrf, { version: 1, ...patch });
    assert.equal(changed.status, 200);
    for (const [key, value] of Object.entries(patch)) assert.equal(changed.body.task[key], value);
    for (const bad of [{ title: null }, { ownerId: null }, { version: 0 }, { version: -1 }, { version: 1.5 }, { version: '2' }, { version: Number.MAX_SAFE_INTEGER + 1 }, { notes: 5 }, { departmentId: 'missing' }, { updatedBy: 'Another person' }, { id: 'replacement' }]) {
      assert.equal((await write(admin, 'patch', `/tasks/${task.id}`, csrf, { version: 2, ...bad })).status, 400);
    }
    assert.equal((await write(admin, 'patch', `/tasks/${task.id}`, csrf, { version: 1, notes: 'Stale overwrite' })).status, 409);
    const current = (await admin.get('/api/tracker')).body.tasks[0];
    assert.deepEqual(current, changed.body.task);
    assert.equal((await admin.get('/api/audit')).body.entries.length, 2);
  });

  test('date validation supports leap days, rejects impossible dates and detects cross-field patches', async () => {
    const response = await write(admin, 'post', '/tasks', csrf, taskBody({ assigned: '2028-02-29', due: '2028-02-29' }));
    assert.equal(response.status, 201);
    for (const value of ['2027-02-29', '2026-04-31', '2026-13-01', '2026-00-01', '2026-01-00', '26-01-01', '2026-1-1', '2026-01-01T00:00:00Z']) {
      assert.equal((await write(admin, 'post', '/tasks', csrf, taskBody({ due: value }))).status, 400, value);
    }
    assert.equal((await write(admin, 'patch', `/tasks/${response.body.task.id}`, csrf, { version: 1, assigned: '2028-03-01' })).status, 400);
    assert.equal((await write(admin, 'patch', `/tasks/${response.body.task.id}`, csrf, { version: 1, due: '' })).status, 200);
  });

  test('long notes and text containing quotes round-trip without executing SQL', async () => {
    const notes = 'a'.repeat(10000);
    const response = await write(admin, 'post', '/tasks', csrf, taskBody({ title: "Vendor's task; DROP TABLE tasks; --", workstream: 'x'.repeat(80), notes }));
    assert.equal(response.status, 201); assert.equal(response.body.task.notes.length, 10000);
    for (const patch of [{ title: 'x'.repeat(201) }, { workstream: 'x'.repeat(81) }, { ownerId: 3 }, { assigned: null }, { departmentId: null }]) {
      assert.equal((await write(admin, 'post', '/tasks', csrf, taskBody(patch))).status, 400);
    }
    // A blank project means no project.
    const loose = await write(admin, 'post', '/tasks', csrf, taskBody({ title: 'No project', workstream: '   ' }));
    assert.equal(loose.status, 201); assert.deepEqual([loose.body.task.workstream, loose.body.task.projectId], ['', '']);
    assert.equal((await admin.get('/api/tracker')).body.tasks.length, 2);
  });

  test('catalog names trim, duplicates are case-insensitive, and missing items return 404', async () => {
    for (const kind of ['departments', 'owners']) {
      const result = await write(admin, 'post', `/${kind}`, csrf, { name: `  QA ${kind}  ` });
      assert.equal(result.status, 201); assert.equal(result.body.item.name, `QA ${kind}`);
      assert.equal((await write(admin, 'post', `/${kind}`, csrf, { name: `qa ${kind}` })).status, 409);
      for (const body of [{ name: '' }, { name: ' ' }, { name: 'a'.repeat(81) }, { name: 1 }, { name: 'Other', id: 'override' }]) assert.equal((await write(admin, 'post', `/${kind}`, csrf, body)).status, 400);
      assert.equal((await write(admin, 'delete', `/${kind}/${randomUUID()}`, csrf)).status, 404);
      assert.equal((await write(admin, 'delete', `/${kind}/${result.body.item.id}`, csrf)).status, 204);
    }
  });

  test('the last department is protected and owners become removable after reassignment', async () => {
    const task = (await write(admin, 'post', '/tasks', csrf, taskBody())).body.task;
    assert.equal((await write(admin, 'delete', `/owners/${owner}`, csrf)).status, 409);
    assert.equal((await write(admin, 'patch', `/tasks/${task.id}`, csrf, { version: 1, ownerId: '' })).status, 200);
    const trial = (await write(admin, 'post', '/owners', csrf, { name: 'Disposable owner' })).body.item;
    assert.equal((await write(admin, 'patch', `/tasks/${task.id}`, csrf, { version: 2, ownerId: trial.id })).status, 200);
    assert.equal((await write(admin, 'patch', `/tasks/${task.id}`, csrf, { version: 3, ownerId: '' })).status, 200);
    assert.equal((await write(admin, 'delete', `/owners/${trial.id}`, csrf)).status, 204);
    await write(admin, 'delete', `/tasks/${task.id}`, csrf, { version: 4 });
    const extra = (await write(admin, 'post', '/departments', csrf, { name: 'Only remaining QA department' })).body.item;
    const list = (await admin.get('/api/tracker')).body.departments;
    for (const item of list.filter((item) => item.id !== extra.id)) assert.equal((await write(admin, 'delete', `/departments/${item.id}`, csrf)).status, 204);
    assert.equal((await write(admin, 'delete', `/departments/${extra.id}`, csrf)).status, 409);
    // Restore the initial department ID for subsequent task simulations.
    await db.prepare('INSERT INTO departments (id,name) VALUES (?,?)').run(dept, 'HR');
    await write(admin, 'delete', `/departments/${extra.id}`, csrf);
  });

  test('account input validation, duplicate emails, name changes and self-protection all work', async () => {
    const fields = { name: '  New colleague  ', email: 'NEW.COLLEAGUE@example.com', role: 'viewer', password };
    const created = await write(admin, 'post', '/users', csrf, fields);
    assert.equal(created.status, 201); assert.equal(created.body.user.name, 'New colleague'); assert.equal(created.body.user.email, 'new.colleague@example.com');
    assert.equal((await write(admin, 'post', '/users', csrf, { ...fields, email: 'new.colleague@example.com' })).status, 409);
    for (const patch of [{ name: ' ' }, { email: 'invalid' }, { password: 'short' }, { role: 'owner' }, { active: true }, { password_hash: 'override' }]) assert.equal((await write(admin, 'post', '/users', csrf, { ...fields, ...patch })).status, 400);
    for (const patch of [{}, { active: 0 }, { role: 'superadmin' }, { name: '' }, { email: 'new@example.com' }, { password_hash: 'unsafe' }]) assert.equal((await write(admin, 'patch', `/users/${created.body.user.id}`, csrf, patch)).status, 400);
    const renamed = await write(admin, 'patch', `/users/${created.body.user.id}`, csrf, { name: 'Renamed colleague' });
    assert.equal(renamed.body.user.name, 'Renamed colleague');
    assert.equal((await write(admin, 'patch', `/users/${randomUUID()}`, csrf, { active: false })).status, 404);
    assert.equal((await write(admin, 'post', `/users/${randomUUID()}/password`, csrf, { password })).status, 404);
    assert.equal((await write(admin, 'post', `/users/${adminId}/password`, csrf, { password })).status, 400);
    assert.equal((await write(admin, 'patch', `/users/${adminId}`, csrf, { role: 'viewer' })).status, 400);
    assert.equal((await write(admin, 'patch', `/users/${adminId}`, csrf, { active: false })).status, 400);
  });

  test('audit pagination returns every event exactly once with the correct details and no secrets', async () => {
    const made = await write(admin, 'post', '/tasks', csrf, taskBody());
    for (let version = 1; version <= 60; version++) assert.equal((await write(admin, 'patch', `/tasks/${made.body.task.id}`, csrf, { version, notes: `Revision ${version}` })).status, 200);
    const first = (await admin.get('/api/audit')).body;
    assert.equal(first.entries.length, 50); assert.equal(first.hasMore, true);
    const second = (await admin.get(`/api/audit?before=${first.entries.at(-1).id}`)).body;
    assert.equal(second.entries.length, 11); assert.equal(second.hasMore, false);
    const entries = [...first.entries, ...second.entries];
    assert.equal(new Set(entries.map((entry) => entry.id)).size, 61);
    assert.equal(first.entries[0].before.notes, 'Revision 59'); assert.equal(first.entries[0].after.notes, 'Revision 60');
    assert.equal(first.entries[0].actor, 'QA Admin');
    assert.ok(!JSON.stringify(entries).includes('scrypt:')); assert.ok(!JSON.stringify(entries).includes(password));
    for (const cursor of ['0', '-1', 'x', '1.1', '2147483648']) assert.equal((await admin.get(`/api/audit?before=${cursor}`)).status, 400);
  });

  test('reports include the selected department and ignore unrelated search-like parameters', async () => {
    const second = (await write(admin, 'post', '/departments', csrf, { name: 'QA report department' })).body.item;
    await write(admin, 'post', '/tasks', csrf, taskBody({ title: 'Included report task', notes: 'Line one\nLine two, "quoted"', due: '2026-09-29' }));
    await write(admin, 'post', '/tasks', csrf, taskBody({ title: 'Excluded report task', departmentId: second.id }));
    for (const format of ['csv', 'pdf']) {
      let req = admin.get(`/api/reports/${format}?departmentId=${dept}&search=does-not-match&status=Done`);
      if (format === 'pdf') req = req.buffer(true).parse((res, cb) => { const chunks = []; res.on('data', (chunk) => chunks.push(chunk)); res.on('end', () => cb(null, Buffer.concat(chunks))); });
      const result = await req;
      assert.equal(result.status, 200); assert.match(result.headers['content-disposition'], new RegExp(`\\.${format}`));
      const contents = format === 'pdf' ? result.body.toString() : result.text;
      assert.match(contents, /Included report task/); assert.ok(!contents.includes('Excluded report task'));
      assert.equal((await admin.get(`/api/reports/${format}?departmentId=${dept}&departmentId=${second.id}`)).status, 400);
    }
    await write(admin, 'delete', '/departments/' + second.id, csrf); // In-use department is intentionally retained.
  });

  test('rate counters reset after their window and password attempts are throttled', async () => {
    const store = new RateLimitStore(db, 'qa:'); store.init({ windowMs: 1000 });
    assert.equal((await store.increment('client')).totalHits, 1);
    assert.equal((await store.increment('client')).totalHits, 2);
    await store.decrement('client'); assert.equal((await store.increment('client')).totalHits, 2);
    await db.prepare('UPDATE rate_limits SET reset_at=? WHERE key=?').run(Date.now() - 1, 'qa:client');
    assert.equal((await store.increment('client')).totalHits, 1);
    await store.resetKey('client'); assert.equal((await store.increment('client')).totalHits, 1);
    for (let i = 0; i < 20; i++) assert.equal((await write(admin, 'post', '/auth/password', csrf, { currentPassword: 'wrong', newPassword: 'Another valid password phrase 7!' })).status, 400);
    assert.equal((await write(admin, 'post', '/auth/password', csrf, { currentPassword: password, newPassword: 'Another valid password phrase 7!' })).status, 429);
  });

  test('many simultaneous readers and writers produce consistent tasks and one winner per version', async () => {
    const responses = await Promise.all(Array.from({ length: 40 }, (_, i) => write(admin, 'post', '/tasks', csrf, taskBody({ title: `Concurrent task ${i}` }))));
    assert.ok(responses.every((result) => result.status === 201));
    const id = responses[0].body.task.id;
    const results = await Promise.all(Array.from({ length: 15 }, (_, i) => write(admin, 'patch', `/tasks/${id}`, csrf, { version: 1, notes: `Winner ${i}` })));
    assert.equal(results.filter((result) => result.status === 200).length, 1);
    assert.equal(results.filter((result) => result.status === 409).length, 14);
    const reads = await Promise.all(Array.from({ length: 15 }, () => admin.get('/api/tracker')));
    assert.ok(reads.every((result) => result.status === 200 && result.body.tasks.length === 40));
    const entries = (await admin.get('/api/audit')).body.entries;
    assert.equal(entries.length, 41);
    assert.equal(reads[0].body.tasks.find((task) => task.id === id).version, 2);
  });
});

test('configuration rejects malformed origins and timezones and accepts both PostgreSQL variable names', () => {
  for (const origin of ['https://example.com/path', 'https://example.com/?q=1', 'https://example.com/#fragment', 'https://user:password@example.com', 'not a URL', 'ftp://example.com']) {
    assert.throws(() => readConfig({ NODE_ENV: 'production', APP_ORIGIN: origin }));
  }
  assert.throws(() => readConfig({ APP_TIMEZONE: 'Invalid/Zone' }));
  const config = readConfig({ NODE_ENV: 'production', APP_ORIGIN: 'https://example.com/', POSTGRES_URL: 'postgres://fake', ADMIN_NAME: 'Shashi', ADMIN_EMAIL: 'shashi@example.com', ADMIN_PASSWORD: password, SEED_TASKS: 'false' });
  assert.equal(config.databaseUrl, 'postgres://fake'); assert.equal(config.appOrigin, 'https://example.com'); assert.equal(config.seedTasks, false);
  assert.equal(readConfig({ NODE_ENV: 'production', APP_ORIGIN: 'https://example.com', SEED_TASKS: 'true' }).seedTasks, false);
});
