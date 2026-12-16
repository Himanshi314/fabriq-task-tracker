import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createApp } from '../server/app.js';
import { bootstrapAdmin } from '../server/security.js';
import { openTestDatabase } from './helpers.js';

// "Forgot password": a one-time link by email, valid for 30 minutes. In development the email goes to the log.
const config = { production: false, appOrigin: 'http://localhost:5173', timezone: 'Asia/Kolkata', trustProxy: 0 };
let db, app;
const origin = (req) => req.set('Origin', config.appOrigin);
async function linkFor(email) {
  const logged = [];
  const log = console.log;
  console.log = (...args) => logged.push(args.join(' '));
  try {
    const res = await origin(request(app).post('/api/auth/forgot')).send({ email });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    return { res, token: (logged.join('\n').match(/#reset=([a-f0-9]{64})/) || [])[1] };
  } finally { console.log = log; }
}

describe('Forgot password by email', () => {
  before(async () => {
    db = await openTestDatabase({ seedTasks: false });
    await bootstrapAdmin(db, { name: 'Super Admin', email: 'boss@example.com', password: 'Super admin rule 2026!' });
    app = await createApp(db, config);
    const signup = await request(app).post('/api/auth/signup').send({ company: 'fabriq', email: 'asha@example.com', password: 'Asha first password 1!' });
    assert.equal(signup.status, 201);
  });
  after(async () => db.close());

  test('the same answer whether or not the email has an account', async () => {
    const unknown = await linkFor('nobody@example.com');
    const known = await linkFor('asha@example.com');
    assert.equal(unknown.token, undefined);
    assert.match(known.token, /^[a-f0-9]{64}$/);
    assert.equal(unknown.res.body.message, known.res.body.message);
  });

  test('the link sets a new password once, signs in and ends old sessions', async () => {
    const old = request.agent(app);
    assert.equal((await old.post('/api/auth/login').send({ company: 'fabriq', email: 'asha@example.com', password: 'Asha first password 1!' })).status, 200);
    const first = await linkFor('asha@example.com');
    const { token } = await linkFor('asha@example.com');
    // Asking again replaces the earlier link.
    assert.equal((await origin(request(app).post('/api/auth/reset')).send({ token: first.token, password: 'Asha new password 2!' })).status, 400);
    const weak = await origin(request(app).post('/api/auth/reset')).send({ token, password: 'short' });
    assert.equal(weak.status, 400);
    const agent = request.agent(app);
    const done = await origin(agent.post('/api/auth/reset')).send({ token, password: 'Asha new password 2!' });
    assert.equal(done.status, 200, JSON.stringify(done.body));
    assert.equal(done.body.user.email, 'asha@example.com');
    assert.equal((await agent.get('/api/auth/me')).status, 200);
    assert.equal((await old.get('/api/auth/me')).status, 401);
    assert.equal((await origin(request(app).post('/api/auth/reset')).send({ token, password: 'Asha third password 3!' })).status, 400);
    assert.equal((await request(app).post('/api/auth/login').send({ company: 'fabriq', email: 'asha@example.com', password: 'Asha first password 1!' })).status, 401);
    assert.equal((await request(app).post('/api/auth/login').send({ company: 'fabriq', email: 'asha@example.com', password: 'Asha new password 2!' })).status, 200);
    const log = await db.prepare("SELECT action FROM audit_log WHERE entity_type='user' AND action LIKE '%reset%' ORDER BY id").all();
    assert.ok(log.some((row) => row.action === 'reset password by email'));
  });

  test('an expired link does not work', async () => {
    const { token } = await linkFor('asha@example.com');
    await db.prepare("UPDATE password_resets SET expires_at='2000-01-01T00:00:00.000Z'").run();
    assert.equal((await origin(request(app).post('/api/auth/reset')).send({ token, password: 'Asha late password 4!' })).status, 400);
  });

  test('the live site without email set up says to ask a Super Admin', async () => {
    const live = await createApp(db, { ...config, production: true, appOrigin: 'https://tracker.example.com', mail: null });
    const res = await request(live).post('/api/auth/forgot').set('Origin', 'https://tracker.example.com').send({ email: 'asha@example.com' });
    assert.equal(res.status, 503);
    assert.match(res.body.error, /Super Admin/);
  });
});
