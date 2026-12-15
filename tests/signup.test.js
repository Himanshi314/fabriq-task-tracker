import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createApp } from '../server/app.js';
import { bootstrapAdmin } from '../server/security.js';
import { parseCompanyDomains } from '../server/config.js';
import { openTestDatabase } from './helpers.js';

// People sign up with their company email, fill their profile once (name, manager, projects), then work.
// No phone number: people are reached on the work email they signed up with.
// Managers see the tasks of the people who report to them; only the Super Admin adds projects.
const config = { production: false, appOrigin: 'http://localhost:5173', timezone: 'Asia/Kolkata', trustProxy: 0, companyDomains: parseCompanyDomains('fabriq:fabriq.in;mtv:mtv.in') };
const adminPassword = 'Signup suite admin 2026!';
let db, app;

function client(agent, csrf) {
  return { agent, send: (method, path, body = {}) => agent[method](path).set('Origin', config.appOrigin).set('X-CSRF-Token', csrf).send(body), get: (path) => agent.get(path) };
}
async function signUp(email, company = 'fabriq', password = 'A long password 2026!') {
  const agent = request.agent(app);
  const res = await agent.post('/api/auth/signup').send({ email, password, company });
  return { res, ...(res.status === 201 ? client(agent, res.body.csrfToken) : {}) };
}

describe('sign-up and profile', () => {
  let admin, projects;
  before(async () => {
    db = await openTestDatabase({ seedTasks: false });
    await bootstrapAdmin(db, { name: 'Super', email: 'super@fabriq.in', password: adminPassword });
    app = await createApp(db, config);
    const agent = request.agent(app);
    let session = await agent.post('/api/auth/login').send({ company: 'fabriq', email: 'super@fabriq.in', password: adminPassword });
    session = await agent.post('/api/auth/password').set('Origin', config.appOrigin).set('X-CSRF-Token', session.body.csrfToken).send({ currentPassword: adminPassword, newPassword: `${adminPassword} changed` });
    admin = client(agent, session.body.csrfToken);
    projects = {};
    for (const name of ['Arka', 'Website']) projects[name] = (await admin.send('post', '/api/projects', { name })).body.project;
  });
  after(async () => db.close());

  test('only company emails sign up, once, with a real password', async () => {
    assert.equal((await signUp('someone@gmail.com')).res.status, 400);
    assert.equal((await signUp('someone@mtv.in', 'fabriq')).res.status, 400);
    assert.equal((await signUp('short@fabriq.in', 'fabriq', 'short')).res.status, 400);
    // 8+ characters with a letter, a number and a special character, like most apps.
    for (const weak of ['Abc12#', 'abcdefgh1', 'abcdefgh#', '12345678#']) assert.equal((await signUp(`weak${weak.length}${weak.at(-1) === '#' ? 's' : 'n'}${weak[0]}@fabriq.in`, 'fabriq', weak)).res.status, 400, weak);
    assert.equal((await signUp('eight@fabriq.in', 'fabriq', 'abcd123#')).res.status, 201);
    const ok = await signUp('asha@fabriq.in');
    assert.equal(ok.res.status, 201);
    assert.equal(ok.res.body.user.profileDone, false);
    assert.equal(ok.res.body.user.mustChangePassword, false);
    assert.equal((await signUp('ASHA@fabriq.in')).res.status, 409);
    const login = await request(app).post('/api/auth/login').send({ company: 'fabriq', email: 'asha@fabriq.in', password: 'A long password 2026!' });
    assert.equal(login.status, 200);
  });

  test('the profile comes first, then picks projects and links the manager', async () => {
    const ashaLogin = await signUp('asha2@fabriq.in');
    const asha2 = ashaLogin;
    assert.equal((await asha2.get('/api/tracker')).status, 403);
    const form = (await asha2.get('/api/profile')).body;
    assert.deepEqual(form.projects.map((p) => p.name), ['Arka', 'Website']);
    assert.equal((await asha2.send('put', '/api/profile', { name: '', company: 'fabriq', managerEmail: '' })).status, 400);
    assert.equal((await asha2.send('put', '/api/profile', { name: 'Asha Rao', phone: '+91 98765 43210', company: 'fabriq', managerEmail: 'asha2@fabriq.in' })).status, 400);
    const saved = await asha2.send('put', '/api/profile', { name: 'Asha Rao', phone: '+91 98765 43210', company: 'fabriq', managerEmail: 'boss@fabriq.in', working: [projects.Website.id], leading: [projects.Arka.id] });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    assert.equal(saved.body.user.profileDone, true);
    assert.equal(saved.body.user.role, 'assignee');
    assert.deepEqual(saved.body.working.sort(), [projects.Arka.id, projects.Website.id].sort());
    assert.deepEqual(saved.body.leading, [projects.Arka.id]);
    const tracker = (await asha2.get('/api/tracker')).body;
    const arka = tracker.projects.find((p) => p.name === 'Arka');
    assert.deepEqual(arka.leads.map((l) => l.name), ['Asha Rao']);
    assert.deepEqual(arka.members.map((m) => m.name), ['Asha Rao']);
    // People can't add projects; the Super Admin does.
    assert.equal((await asha2.send('post', '/api/projects', { name: 'Side project' })).status, 403);
    // Two people may share a name; each email is its own person with its own tasks.
    const other = await signUp('other@fabriq.in');
    const twin = await other.send('put', '/api/profile', { name: 'Asha Rao', phone: '9876543210', company: 'fabriq', managerEmail: '' });
    assert.equal(twin.status, 200);
    assert.notEqual(twin.body.user.ownerId, saved.body.user.ownerId);
    // The Super Admin sees everyone's details in one directory.
    const people = (await admin.get('/api/people')).body.people;
    const asha = people.find((p) => p.email === 'asha2@fabriq.in');
    assert.equal(asha.phone, '', 'a phone number is no longer stored');
    assert.deepEqual(asha.manager, { email: 'boss@fabriq.in', name: '', joined: false });
    assert.deepEqual(asha.leading, ['Arka']);
    // Everyone can see the directory (to find and contact people), but only Super Admins change accounts.
    assert.equal((await other.get('/api/people')).status, 200);
    assert.equal((await other.get('/api/users')).status, 403);
  });

  test('a manager who joins later sees the people who named them, and only them', async () => {
    const ravi = await signUp('ravi@fabriq.in');
    await ravi.send('put', '/api/profile', { name: 'Ravi', phone: '9876543210', company: 'fabriq', managerEmail: 'BOSS@fabriq.in' });
    const task = { title: 'Ravi’s report', departmentId: (await admin.get('/api/tracker')).body.departments[0].id, workstream: '', status: 'In progress', priority: 'Medium', ownerId: '', assigned: '', due: '', notes: '' };
    const me = (await ravi.get('/api/auth/me')).body.user;
    assert.equal((await ravi.send('post', '/api/tasks', { ...task, ownerId: me.ownerId })).status, 201);
    const stranger = await signUp('stranger@fabriq.in');
    await stranger.send('put', '/api/profile', { name: 'Stranger', phone: '9876543210', company: 'fabriq', managerEmail: '' });
    assert.deepEqual((await stranger.get('/api/tracker')).body.tasks, []);
    const boss = await signUp('boss@fabriq.in');
    await boss.send('put', '/api/profile', { name: 'Boss', phone: '9876543210', company: 'fabriq', managerEmail: '' });
    const view = (await boss.get('/api/tracker')).body;
    assert.equal(view.team.length, 2);
    assert.deepEqual(view.tasks.map((t) => t.title), ['Ravi’s report']);
  });

  test('the live site keeps sign-up closed until company domains are set', async () => {
    const closed = await createApp(db, { ...config, production: true, companyDomains: {} });
    const res = await request(closed).post('/api/auth/signup').set('Origin', config.appOrigin).send({ email: 'x@fabriq.in', password: 'A long password 2026!', company: 'fabriq' });
    assert.equal(res.status, 403);
  });
});
