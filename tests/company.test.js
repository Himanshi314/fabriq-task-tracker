import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createApp } from '../server/app.js';
import { bootstrapAdmin } from '../server/security.js';
import { parseCompanyDomains, emailMatchesCompany, companyForEmail } from '../server/config.js';
import { openTestDatabase } from './helpers.js';

// Sign-in: the person picks fabrIQ or MEIL Tech Ventures, their work email must belong to it,
// and their account then carries that company (its workspace takes that brand).
const adminPassword = 'Company suite admin 2026!';
const companyDomains = parseCompanyDomains('fabriq:fabriq.example; mtv:mtv.example,meiltv.example');
const config = { production: false, appOrigin: 'http://localhost:5173', timezone: 'Asia/Kolkata', trustProxy: 0, companyDomains };
let db, app;
const login = (body) => request(app).post('/api/auth/login').send(body);

describe('company at sign-in', () => {
  before(async () => {
    db = await openTestDatabase({ seedTasks: false });
    await bootstrapAdmin(db, { name: 'HR', email: 'hr@fabriq.example', password: adminPassword });
    app = await createApp(db, config);
  });
  after(async () => db.close());

  test('domains are read per company and matched by domain, subdomains included', () => {
    assert.deepEqual(companyDomains, { fabriq: ['fabriq.example'], mtv: ['mtv.example', 'meiltv.example'] });
    assert.ok(emailMatchesCompany('a@meiltv.example', 'mtv', companyDomains));
    assert.ok(emailMatchesCompany('a@hq.fabriq.example', 'fabriq', companyDomains));
    assert.ok(!emailMatchesCompany('a@fabriq.example', 'mtv', companyDomains));
    assert.ok(!emailMatchesCompany('a@notfabriq.example', 'fabriq', companyDomains));
    assert.ok(emailMatchesCompany('a@anything.example', 'mtv', {}), 'no domains set: no check');
    assert.equal(companyForEmail('a@mtv.example', companyDomains), 'mtv');
    assert.equal(companyForEmail('a@elsewhere.example', companyDomains), 'fabriq');
  });

  test('a company must be chosen', async () => {
    const response = await login({ email: 'hr@fabriq.example', password: adminPassword });
    assert.equal(response.status, 400);
  });

  test('an email from the other company is refused before the password is checked', async () => {
    const response = await login({ email: 'hr@fabriq.example', password: 'wrong anyway', company: 'mtv' });
    assert.equal(response.status, 400);
    assert.match(response.body.error, /MEIL Tech Ventures/);
  });

  test('the matching company signs in and is stored on the account', async () => {
    const response = await login({ email: 'hr@fabriq.example', password: adminPassword, company: 'fabriq' });
    assert.equal(response.status, 200);
    assert.equal(response.body.user.company, 'fabriq');
  });

  test('a new account takes its company from its email domain', async () => {
    const agent = request.agent(app);
    let session = await agent.post('/api/auth/login').send({ email: 'hr@fabriq.example', password: adminPassword, company: 'fabriq' });
    let csrf = session.body.csrfToken;
    if (session.body.user.mustChangePassword) {
      session = await agent.post('/api/auth/password').set('Origin', config.appOrigin).set('X-CSRF-Token', csrf).send({ currentPassword: adminPassword, newPassword: `${adminPassword} 2` });
      csrf = session.body.csrfToken;
    }
    const created = await agent.post('/api/users').set('Origin', config.appOrigin).set('X-CSRF-Token', csrf)
      .send({ name: 'Navya', email: 'navya@mtv.example', role: 'viewer', password: 'Navya temporary 2026!' });
    assert.equal(created.status, 201);
    assert.equal(created.body.user.company, 'mtv');
    const signedIn = await login({ email: 'navya@mtv.example', password: 'Navya temporary 2026!', company: 'mtv' });
    assert.equal(signedIn.status, 200);
    assert.equal(signedIn.body.user.company, 'mtv');
  });
});
