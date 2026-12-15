import { test } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { openTestDatabase } from './helpers.js';
import { openDatabase, allTasks } from '../server/database.js';
import { bootstrapAdmin } from '../server/security.js';
import { createApp } from '../server/app.js';
import handler from '../api/index.js';

const password = 'Production simulation initial password 7!';
const origin = 'https://tracker.example.com';
const config = { production: true, appOrigin: origin, timezone: 'Asia/Kolkata', trustProxy: 1 };

test('production enforces Secure cookies, strict origins, CSRF and security headers', async () => {
  const db = await openTestDatabase({ seedTasks: false });
  try {
    await bootstrapAdmin(db, { name: 'Shashi', email: 'shashi@example.com', password });
    const app = await createApp(db, config);
    const login = await request(app).post('/api/auth/login').set('Origin', origin).send({ company: 'fabriq', email: 'shashi@example.com', password });
    assert.equal(login.status, 200);
    const cookie = login.headers['set-cookie'][0].split(';')[0];
    for (const flag of ['Secure', 'HttpOnly', 'SameSite=Lax']) assert.ok(login.headers['set-cookie'][0].includes(flag));
    assert.match(login.headers['content-security-policy'], /script-src 'self'/);
    assert.match(login.headers['strict-transport-security'], /max-age=/);
    assert.equal(login.headers['x-frame-options'], 'SAMEORIGIN');
    const changed = await request(app).post('/api/auth/password').set('Cookie', cookie).set('Origin', origin).set('X-CSRF-Token', login.body.csrfToken)
      .send({ currentPassword: password, newPassword: 'Production changed password phrase 7!' });
    assert.equal(changed.status, 200);
    const auth = changed.headers['set-cookie'][0].split(';')[0];
    for (const other of ['http://tracker.example.com', 'https://attacker.example', 'http://localhost:5173', 'https://tracker.example.com.attacker.example']) {
      assert.equal((await request(app).post('/api/auth/logout').set('Cookie', auth).set('Origin', other).set('X-CSRF-Token', changed.body.csrfToken).send({})).status, 403);
    }
    assert.equal((await request(app).post('/api/auth/logout').set('Cookie', auth).set('Origin', origin).send({})).status, 403);
    assert.equal((await request(app).get('/api/tracker').set('Cookie', auth)).status, 200);
    const logout = await request(app).post('/api/auth/logout').set('Cookie', auth).set('Origin', origin).set('X-CSRF-Token', changed.body.csrfToken).send({});
    assert.equal(logout.status, 204); assert.match(logout.headers['set-cookie'][0], /Secure/);
    assert.equal((await request(app).get('/api/tracker').set('Cookie', auth)).status, 401);
  } finally { await db.close(); }
});

test('the production frontend, supplied logo and SPA routes are served without source or secret files', async () => {
  const db = await openTestDatabase({ seedTasks: false });
  try {
    const app = await createApp(db, config);
    const index = await request(app).get('/');
    assert.equal(index.status, 200); assert.match(index.headers['content-type'], /text\/html/);
    const asset = index.text.match(/src="([^"]+\.js)"/)[1];
    const javascript = await request(app).get(asset);
    assert.equal(javascript.status, 200); assert.match(javascript.headers['cache-control'], /immutable/);
    assert.match(javascript.text, /fabriq-logo\.png/);
    assert.ok(!javascript.text.includes('ADMIN_PASSWORD=')); assert.ok(!javascript.text.includes('password_hash'));
    const logo = await request(app).get('/fabriq-logo.png');
    assert.equal(logo.status, 200); assert.match(logo.headers['content-type'], /image\/png/);
    const icon = await request(app).get('/favicon.png');
    assert.equal(icon.status, 200); assert.match(icon.headers['content-type'], /image\/png/);
    assert.match(index.text, /href="\/favicon\.png\?v=white-512" type="image\/png"/);
    // Android Chrome needs the manifest, square 192/512 icons and the service worker to install the app.
    assert.match(index.text, /<link rel="manifest" href="\/manifest\.webmanifest" \/>/);
    assert.match(index.text, /<link rel="apple-touch-icon" href="\/icons\/apple-touch-icon\.png" \/>/);
    const manifest = await request(app).get('/manifest.webmanifest');
    assert.equal(manifest.status, 200); assert.match(manifest.headers['content-type'], /application\/manifest\+json/);
    const { start_url: startUrl, display, icons } = JSON.parse(manifest.text);
    assert.equal(startUrl, '/'); assert.equal(display, 'standalone');
    for (const size of ['192x192', '512x512']) for (const purpose of ['any', 'maskable']) assert.ok(icons.some((item) => item.sizes === size && item.purpose === purpose), `${purpose} ${size} icon`);
    for (const src of [...icons.map((item) => item.src), '/icons/apple-touch-icon.png']) {
      const image = await request(app).get(src);
      assert.equal(image.status, 200, src); assert.match(image.headers['content-type'], /image\/png/);
    }
    const worker = await request(app).get('/sw.js');
    assert.equal(worker.status, 200); assert.match(worker.headers['content-type'], /javascript/);
    assert.match(worker.text, /addEventListener\('fetch'/);
    for (const route of ['/nested/client/route', '/.env', '/server/app.js', '/data/postgres', '/.local-credentials.txt']) {
      const response = await request(app).get(route);
      assert.equal(response.status, 200); assert.match(response.headers['content-type'], /text\/html/);
      assert.equal(response.text, index.text);
    }
  } finally { await db.close(); }
});

test('the Vercel function returns a safe, uncached 503 when required configuration is missing', async () => {
  const keys = ['DATABASE_URL', 'POSTGRES_URL', 'APP_ORIGIN'];
  const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  const errors = [];
  const original = console.error;
  try {
    console.error = (...args) => errors.push(args.join(' '));
    process.env.DATABASE_URL = ''; process.env.POSTGRES_URL = ''; process.env.APP_ORIGIN = origin;
    const server = (await import('node:http')).createServer(handler);
    const result = await request(server).get('/api/health');
    assert.equal(result.status, 503); assert.equal(result.headers['cache-control'], 'no-store');
    assert.match(result.headers['content-type'], /json/);
    assert.deepEqual(result.body, { error: 'The tracker is temporarily unavailable. Please try again shortly.' });
    assert.ok(!result.text.includes('DATABASE_URL')); assert.ok(errors.length > 0);
  } finally {
    console.error = original;
    for (const key of keys) { if (previous[key] === undefined) delete process.env[key]; else process.env[key] = previous[key]; }
  }
});

test('multiple PostgreSQL cold starts stay free of reference data and create only one initial HR admin', { skip: !process.env.TEST_DATABASE_URL }, async () => {
  const fixture = await openTestDatabase({ seedTasks: false });
  const connections = [];
  try {
    await fixture.exec('DROP SCHEMA ' + new URL(fixture.testDatabaseUrl).searchParams.get('options').split('=')[1] + ' CASCADE; CREATE SCHEMA ' + new URL(fixture.testDatabaseUrl).searchParams.get('options').split('=')[1]);
    const instances = await Promise.all(Array.from({ length: 6 }, async () => {
      const db = await openDatabase({ databaseUrl: fixture.testDatabaseUrl, production: true, seedTasks: true });
      connections.push(db);
      await bootstrapAdmin(db, { name: 'Shashi', email: 'shashi@example.com', password });
      return db;
    }));
    assert.equal((await allTasks(instances[0])).length, 0);
    assert.equal(Number((await instances[0].prepare('SELECT count(*) AS count FROM owners').get()).count), 0);
    assert.equal(Number((await instances[0].prepare('SELECT count(*) AS count FROM users').get()).count), 1);
    assert.equal(Number((await instances[0].prepare('SELECT count(*) AS count FROM departments').get()).count), 3);
    const schema = (await instances[0].prepare('SELECT * FROM schema_migrations ORDER BY version').all());
    assert.deepEqual(schema, [{ version: 1 }, { version: 2 }, { version: 3 }]);
    const app = await createApp(instances[0], config);
    const login = await request(app).post('/api/auth/login').set('Origin', origin).send({ company: 'fabriq', email: 'shashi@example.com', password });
    assert.equal(login.status, 200); assert.equal(login.body.user.mustChangePassword, true);
    const changed = await request(app).post('/api/auth/password').set('Origin', origin).set('Cookie', login.headers['set-cookie'][0].split(';')[0])
      .set('X-CSRF-Token', login.body.csrfToken).send({ currentPassword: password, newPassword: 'Clean production password phrase 7!' });
    assert.equal(changed.status, 200);
    const cookie = changed.headers['set-cookie'][0].split(';')[0];
    const tracker = await request(app).get('/api/tracker').set('Cookie', cookie);
    assert.equal(tracker.status, 200); assert.deepEqual(tracker.body.tasks, []); assert.deepEqual(tracker.body.owners, []);
    assert.equal((await request(app).get('/api/users').set('Cookie', cookie)).body.users.length, 1);
    assert.equal((await request(app).get('/api/reports/csv').set('Cookie', cookie)).status, 200);
    assert.equal((await request(app).get('/api/reports/pdf').set('Cookie', cookie)).status, 200);
    const owner = await request(app).post('/api/owners').set('Origin', origin).set('Cookie', cookie).set('X-CSRF-Token', changed.body.csrfToken).send({ name: 'Shashi' });
    assert.equal(owner.status, 201);
    const task = await request(app).post('/api/tasks').set('Origin', origin).set('Cookie', cookie).set('X-CSRF-Token', changed.body.csrfToken).send({
      title: 'First real setup task', departmentId: tracker.body.departments[0].id, workstream: 'Office setup', ownerId: owner.body.item.id,
      status: 'Not started', priority: 'High', assigned: '', due: '', notes: '',
    });
    assert.equal(task.status, 201);
    assert.equal((await request(app).get('/api/tracker').set('Cookie', cookie)).body.tasks.length, 1);
  } finally { await Promise.all(connections.map((db) => db.close())); await fixture.close(); }
});

test('the Vercel function retries failed initialization and serves concurrent requests after configuration is fixed', { skip: !process.env.TEST_DATABASE_URL }, async () => {
  const fixture = await openTestDatabase({ seedTasks: false });
  const keys = ['DATABASE_URL', 'POSTGRES_URL', 'APP_ORIGIN', 'ADMIN_EMAIL', 'ADMIN_NAME', 'ADMIN_PASSWORD'];
  const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  const server = (await import('node:http')).createServer(handler);
  try {
    process.env.DATABASE_URL = fixture.testDatabaseUrl; process.env.POSTGRES_URL = ''; process.env.APP_ORIGIN = origin;
    process.env.ADMIN_EMAIL = 'shashi@example.com'; process.env.ADMIN_NAME = 'Shashi'; process.env.ADMIN_PASSWORD = password;
    const results = await Promise.all(Array.from({ length: 6 }, () => request(server).get('/api/health')));
    assert.ok(results.every((result) => result.status === 200 && result.body.status === 'ok'));
    assert.equal(Number((await fixture.prepare('SELECT count(*) AS count FROM users').get()).count), 1);
    const login = await request(server).post('/api/auth/login').set('Origin', origin).send({ company: 'fabriq', email: 'shashi@example.com', password });
    assert.equal(login.status, 200); assert.equal(login.body.user.name, 'Shashi'); assert.equal(login.body.user.mustChangePassword, true);
    const auth = login.headers['set-cookie'][0].split(';')[0];
    const changed = await request(server).post('/api/auth/password').set('Cookie', auth).set('Origin', origin).set('X-CSRF-Token', login.body.csrfToken)
      .send({ currentPassword: password, newPassword: 'Serverless changed password phrase 7!' });
    assert.equal(changed.status, 200);
    const signedIn = changed.headers['set-cookie'][0].split(';')[0];
    const tracker = await request(server).get('/api/tracker?path=tracker').set('Cookie', signedIn);
    assert.equal(tracker.status, 200); assert.deepEqual(tracker.body.tasks, []);
  } finally {
    for (const key of keys) { if (previous[key] === undefined) delete process.env[key]; else process.env[key] = previous[key]; }
    await fixture.close();
  }
});
