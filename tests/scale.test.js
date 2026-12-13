import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { createApp } from '../server/app.js';
import { bootstrapAdmin } from '../server/security.js';
import { openTestDatabase } from './helpers.js';

// The hand-over flow at office size: the Super Admin adds projects, then 200 people sign up from one office network,
// fill in their profile (manager + projects) and work; every dashboard still loads quickly and shows the right tasks.
const config = { production: false, appOrigin: 'http://localhost:5173', timezone: 'Asia/Kolkata', trustProxy: 0 };
const PEOPLE = 200, TASKS_EACH = 15, PROJECTS = 25;
let db, app;
const client = (agent, csrf) => ({ agent, send: (method, path, body = {}) => agent[method](path).set('Origin', config.appOrigin).set('X-CSRF-Token', csrf).send(body) });
const timed = async (fn) => { const start = performance.now(); const result = await fn(); return [result, performance.now() - start]; };

describe('office scale', () => {
  let admin, projects, people = [];
  before(async () => {
    db = await openTestDatabase({ seedTasks: false });
    await bootstrapAdmin(db, { name: 'Super Admin', email: 'boss@fabriq.example', password: 'Scale suite admin 2026!' });
    app = await createApp(db, config);
    const agent = request.agent(app);
    let session = await agent.post('/api/auth/login').send({ company: 'fabriq', email: 'boss@fabriq.example', password: 'Scale suite admin 2026!' });
    session = await agent.post('/api/auth/password').set('Origin', config.appOrigin).set('X-CSRF-Token', session.body.csrfToken).send({ currentPassword: 'Scale suite admin 2026!', newPassword: 'Scale suite admin 2026! changed' });
    admin = client(agent, session.body.csrfToken);
    for (let i = 0; i < PROJECTS; i++) assert.equal((await admin.send('post', '/api/projects', { name: `Project ${i}` })).status, 201);
    projects = (await admin.agent.get('/api/tracker')).body.projects;
  });
  after(async () => db.close());

  test(`${PEOPLE} people sign up from one network, fill their profile and work`, { timeout: 600000 }, async () => {
    const departmentId = (await admin.agent.get('/api/tracker')).body.departments[0].id;
    for (let i = 0; i < PEOPLE; i++) {
      const agent = request.agent(app);
      const email = `person${i}@fabriq.example`;
      const signup = await agent.post('/api/auth/signup').send({ company: 'fabriq', email, password: `Person ${i} password 2026!` });
      assert.equal(signup.status, 201, JSON.stringify(signup.body));
      const me = client(agent, signup.body.csrfToken);
      // Ten managers; everyone else reports to one of them. Two people share a name on purpose.
      const managerEmail = i < 10 ? '' : `person${i % 10}@fabriq.example`;
      const working = [projects[i % PROJECTS].id, projects[(i + 7) % PROJECTS].id];
      const profile = await me.send('put', '/api/profile', { name: i % 50 === 1 ? 'Rahul Sharma' : `Person ${i}`, phone: '+91 98765 43210', company: 'fabriq', managerEmail, working, leading: i < PROJECTS ? [projects[i].id] : [] });
      assert.equal(profile.status, 200, JSON.stringify(profile.body));
      people.push({ ...me, email, ownerId: profile.body.profile?.ownerId });
    }
    // Tasks go straight into the database to keep the test quick; the API paths are covered elsewhere.
    const owners = (await db.prepare('SELECT u.email, u.owner_id FROM users u WHERE u.email LIKE ?').all('person%'));
    const ownerOf = new Map(owners.map((row) => [row.email, row.owner_id]));
    const stamp = new Date().toISOString();
    for (const [index, person] of people.entries()) for (let t = 0; t < TASKS_EACH; t++) {
      const project = t % 4 ? projects[(index + t) % PROJECTS] : null;
      await db.prepare(`INSERT INTO tasks (id, title, department_id, workstream, project_id, status, priority, owner_id, assigned, due, notes, sort_order, created_at, updated_at, acceptance, version)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?, 'accepted', 1)`).run(randomUUID(), `Task ${t} of ${person.email}`, departmentId, project?.name || '', project?.id || null, ['Not started', 'In progress', 'Done', 'Blocked'][t % 4], 'Medium', ownerOf.get(person.email), '2026-12-01', '2026-12-20', '', index * TASKS_EACH + t, stamp, stamp);
    }
    assert.equal(Number((await db.prepare('SELECT count(*) AS n FROM tasks').get()).n), PEOPLE * TASKS_EACH);

    const [everything, adminMs] = await timed(() => admin.agent.get('/api/tracker'));
    assert.equal(everything.status, 200);
    assert.equal(everything.body.tasks.length, PEOPLE * TASKS_EACH);
    const [directory, peopleMs] = await timed(() => admin.agent.get('/api/people'));
    assert.equal(directory.body.people.length, PEOPLE + 1);
    const manager = people[3];
    const [team, managerMs] = await timed(() => manager.agent.get('/api/tracker'));
    // A manager sees their own tasks and their 19 reportees' (plus tasks in a project they lead).
    const mine = new Set([manager.email, ...people.filter((p, i) => i >= 10 && i % 10 === 3).map((p) => p.email)]);
    for (const email of mine) assert.ok(team.body.tasks.some((task) => task.title.endsWith(` of ${email}`)), email);
    assert.ok(team.body.tasks.length < PEOPLE * TASKS_EACH / 2);
    const employee = people[150];
    const [own, employeeMs] = await timed(() => employee.agent.get('/api/tracker'));
    assert.ok(own.body.tasks.every((task) => task.title.endsWith(` of ${employee.email}`) || task.workstream), 'an employee only sees their own tasks (and projects they lead)');
    console.log(`# dashboard load with ${PEOPLE} people / ${PEOPLE * TASKS_EACH} tasks: admin ${adminMs.toFixed(0)}ms, people ${peopleMs.toFixed(0)}ms, manager ${managerMs.toFixed(0)}ms, employee ${employeeMs.toFixed(0)}ms`);
    for (const ms of [adminMs, peopleMs, managerMs, employeeMs]) assert.ok(ms < 3000, `${ms}ms`);
    // Everyone refreshing at once (the dashboard refreshes every minute).
    const [all, burstMs] = await timed(() => Promise.all(people.slice(0, 50).map((person) => person.agent.get('/api/tracker'))));
    assert.ok(all.every((response) => response.status === 200));
    console.log(`# 50 dashboards refreshing at the same moment: ${burstMs.toFixed(0)}ms`);
  });
});
