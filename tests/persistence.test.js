import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { openDatabase, allTasks, audit, transaction } from '../server/database.js';
import { createApp } from '../server/app.js';
import { bootstrapAdmin } from '../server/security.js';

// Written when HR admins created every task; the Super Admin rule itself is tested in tests/super-admin.test.js.
const config = { production: false, appOrigin: 'http://localhost:5173', timezone: 'Asia/Kolkata', trustProxy: 0, superAdminTasks: true };
const initialPassword = 'Local persistence temporary password 7!';
const password = 'Local persistence permanent password 7!';

test('tasks, accounts, sessions and audit history survive closing and reopening the local database', async () => {
  const folder = await mkdtemp(path.join(tmpdir(), 'fabriq-persistence-'));
  let db;
  try {
    const databaseConfig = { localDbPath: path.join(folder, 'nested', 'postgres'), seedTasks: true };
    db = await openDatabase(databaseConfig);
    await bootstrapAdmin(db, { name: 'Shashi', email: 'shashi@example.com', password: initialPassword });
    let app = await createApp(db, config);
    const login = await request(app).post('/api/auth/login').send({ company: 'fabriq', email: 'shashi@example.com', password: initialPassword });
    assert.equal(login.status, 200);
    const changed = await request(app).post('/api/auth/password').set('Cookie', login.headers['set-cookie'])
      .set('X-CSRF-Token', login.body.csrfToken).send({ currentPassword: initialPassword, newPassword: password });
    assert.equal(changed.status, 200);
    const cookie = changed.headers['set-cookie'].map((value) => value.split(';')[0]);
    const token = changed.body.csrfToken;
    const tracker = (await request(app).get('/api/tracker').set('Cookie', cookie)).body;
    const created = await request(app).post('/api/tasks').set('Cookie', cookie).set('X-CSRF-Token', token).send({
      title: 'Keep this task after restarting', departmentId: tracker.departments[0].id, workstream: 'Persistence test',
      status: 'Blocked', priority: 'High', ownerId: tracker.owners[0].id, assigned: '2026-09-30', due: '2026-10-05', notes: 'This note must also survive.',
    });
    assert.equal(created.status, 201);
    const id = created.body.task.id;
    await db.close(); db = undefined;

    db = await openDatabase({ ...databaseConfig, seedTasks: false });
    // New bootstrap settings must not create a developer account or replace Shashi.
    await bootstrapAdmin(db, { name: 'Developer', email: 'developer@example.com', password: 'Different temporary password 7!' });
    app = await createApp(db, config);
    const restored = await request(app).get('/api/tracker').set('Cookie', cookie);
    assert.equal(restored.status, 200, 'The persisted session must still authenticate after restart.');
    assert.equal(restored.body.tasks.length, 12, 'Reference tasks must not be reseeded or lost.');
    const task = restored.body.tasks.find((item) => item.id === id);
    assert.equal(task.notes, 'This note must also survive.');
    assert.equal(task.status, 'Blocked');
    assert.equal(task.updatedBy, 'Shashi');
    const users = await request(app).get('/api/users').set('Cookie', cookie);
    assert.deepEqual(users.body.users.map((user) => user.email), ['shashi@example.com']);
    const freshLogin = await request(app).post('/api/auth/login').send({ company: 'fabriq', email: 'shashi@example.com', password });
    assert.equal(freshLogin.status, 200);
    assert.equal(freshLogin.body.user.mustChangePassword, false);
    const log = await request(app).get('/api/audit').set('Cookie', cookie);
    assert.ok(log.body.entries.some((entry) => entry.entityName === task.title && entry.action === 'created'));
    assert.equal((await request(app).patch(`/api/tasks/${id}`).set('Cookie', cookie).set('X-CSRF-Token', token).send({ version: 1, status: 'Done' })).status, 200);
  } finally {
    await db?.close();
    await rm(folder, { recursive: true, force: true });
  }
});

test('a failed transaction cannot leave a partial task change or audit entry', async () => {
  const db = await openDatabase();
  try {
    const original = (await allTasks(db)).find((task) => task.id === 't04');
    await assert.rejects(() => transaction(db, async () => {
      await db.prepare('UPDATE tasks SET notes=? WHERE id=?').run('An incomplete update', original.id);
      await audit(db, null, 'updated', 'task', original.id, original.title, original, { notes: 'An incomplete update' });
      throw new Error('Simulated failure after writing');
    }), /Simulated failure/);
    assert.equal((await allTasks(db)).find((task) => task.id === original.id).notes, original.notes);
    assert.equal((await db.prepare('SELECT count(*) AS count FROM audit_log').get()).count, 0);
  } finally { await db.close(); }
});

test('starting an empty tracker keeps zero tasks and one initial HR admin', async () => {
  const db = await openDatabase({ seedTasks: false });
  try {
    await bootstrapAdmin(db, { name: 'Shashi', email: 'shashi@example.com', password: initialPassword });
    await bootstrapAdmin(db, { name: 'Shashi', email: 'shashi@example.com', password: initialPassword });
    assert.equal((await allTasks(db)).length, 0);
    assert.equal((await db.prepare('SELECT count(*) AS count FROM users').get()).count, 1);
  } finally { await db.close(); }
});

test('an unsupported newer database schema fails safely and can be reopened after repair', async () => {
  const folder = await mkdtemp(path.join(tmpdir(), 'fabriq-schema-qa-'));
  const config = { localDbPath: path.join(folder, 'postgres'), seedTasks: false };
  let db;
  try {
    db = await openDatabase(config);
    await db.prepare('INSERT INTO schema_migrations (version) VALUES (?)').run(17);
    await db.close(); db = undefined;
    await assert.rejects(() => openDatabase(config), /newer app version/);
    // An operator can repair the isolated fixture after a failed initialization.
    const { PGlite } = await import('@electric-sql/pglite');
    const repair = new PGlite(config.localDbPath);
    await repair.waitReady;
    try { await repair.query('DELETE FROM schema_migrations WHERE version=17'); }
    finally { await repair.close(); }
    db = await openDatabase(config);
    assert.equal((await allTasks(db)).length, 0);
  } finally { await db?.close(); await rm(folder, { recursive: true, force: true }); }
});
