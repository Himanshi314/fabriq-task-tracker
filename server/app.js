import express from 'express';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { rateLimit } from 'express-rate-limit';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { allTasks, getTask, publicUser, now, transaction, audit } from './database.js';
import { authenticate, requireAdmin, requireReader, requireTaskUpdater, requirePasswordChanged, hashPassword, verifyPassword, setSession, clearSession, sessionPayload } from './security.js';
import { taskSchema, patchTaskSchema, assigneePatchSchema, versionSchema, loginSchema, changePasswordSchema, catalogSchema, createUserSchema, patchUserSchema, passwordSchema, validateDates, fail } from './validation.js';
import { todayIn } from './config.js';
import { createCsv, createPdf } from './reports.js';
import { RateLimitStore } from './rate-limit-store.js';

export async function createApp(db, config) {
  const app = express();
  app.disable('x-powered-by');
  if (config.trustProxy) app.set('trust proxy', config.trustProxy);
  app.use(helmet({
    contentSecurityPolicy: config.production ? { directives: { 'script-src': ["'self'"], 'style-src': ["'self'", "'unsafe-inline'"], 'connect-src': ["'self'"], 'img-src': ["'self'", 'data:'], 'upgrade-insecure-requests': [] } } : false,
    strictTransportSecurity: config.production ? undefined : false,
  }));
  app.use(express.json({ limit: '64kb' }));
  app.use(cookieParser());
  const allowedOrigins = new Set([config.appOrigin]);
  if (!config.production) {
    const localOrigin = new URL(config.appOrigin);
    if (['localhost', '127.0.0.1'].includes(localOrigin.hostname)) {
      localOrigin.hostname = localOrigin.hostname === 'localhost' ? '127.0.0.1' : 'localhost';
      allowedOrigins.add(localOrigin.origin);
    }
  }
  app.use('/api', (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
      const origin = req.get('Origin');
      if (origin && !allowedOrigins.has(origin)) return res.status(403).json({ error: 'Requests must come from this application.' });
      if (req.get('Sec-Fetch-Site') === 'cross-site') return res.status(403).json({ error: 'Cross-site requests are not allowed.' });
      if (!req.is('application/json')) return res.status(415).json({ error: 'Use application/json.' });
    }
    next();
  });
  app.get('/api/health', async (req, res) => {
    await db.prepare('SELECT 1').get();
    res.json({ status: 'ok' });
  });
  const loginLimiter = rateLimit({ store: new RateLimitStore(db, 'login:'), skipSuccessfulRequests: true, windowMs: 15 * 60 * 1000, limit: 20, standardHeaders: 'draft-8', legacyHeaders: false, message: { error: 'Too many sign-in attempts. Try again in 15 minutes.' } });
  const passwordLimiter = rateLimit({ store: new RateLimitStore(db, 'password:'), windowMs: 15 * 60 * 1000, limit: 20, standardHeaders: 'draft-8', legacyHeaders: false, message: { error: 'Too many password attempts. Try again in 15 minutes.' } });
  const dummyHash = await hashPassword(randomUUID());
  app.post('/api/auth/login', loginLimiter, async (req, res) => {
    const { email, password } = loginSchema.parse(req.body);
    const user = await db.prepare('SELECT * FROM users WHERE lower(email)=lower(?)').get(email);
    const valid = await verifyPassword(password, user?.password_hash || dummyHash);
    if (!user || !user.active || !valid) return res.status(401).json({ error: 'Email or password is incorrect.' });
    // A password reset or account removal during hashing must also invalidate this login.
    const current = await db.prepare('SELECT * FROM users WHERE id=?').get(user.id);
    if (!current?.active || current.password_hash !== user.password_hash) return res.status(401).json({ error: 'Email or password is incorrect.' });
    res.json(sessionPayload(current, await setSession(db, config, res, current.id)));
  });

  app.use('/api', authenticate(db));
  app.get('/api/auth/me', async (req, res) => res.json(sessionPayload(req.user, req.user.csrf_token)));
  app.post('/api/auth/logout', async (req, res) => {
    await db.prepare('DELETE FROM sessions WHERE token_hash=?').run(req.user.token_hash);
    clearSession(res, config);
    res.status(204).end();
  });
  app.post('/api/auth/password', passwordLimiter, async (req, res) => {
    const { currentPassword, newPassword } = changePasswordSchema.parse(req.body);
    if (!await verifyPassword(currentPassword, req.user.password_hash)) return res.status(400).json({ error: 'Current password is incorrect.' });
    if (currentPassword === newPassword) return res.status(400).json({ error: 'Choose a different password.' });
    const hash = await hashPassword(newPassword);
    await transaction(db, async () => {
      const current = await db.prepare('SELECT * FROM users WHERE id=? FOR UPDATE').get(req.user.id);
      if (!current?.active || current.password_hash !== req.user.password_hash) fail(409, 'Your account changed. Sign in again.');
      await db.prepare('UPDATE users SET password_hash=?,must_change_password=0,updated_at=? WHERE id=?').run(hash, now(), req.user.id);
      await db.prepare('DELETE FROM sessions WHERE user_id=?').run(req.user.id);
      await audit(db, req.user, 'changed password', 'user', req.user.id, req.user.name);
    });
    const user = await db.prepare('SELECT * FROM users WHERE id=?').get(req.user.id);
    res.json(sessionPayload(user, await setSession(db, config, res, req.user.id)));
  });

  app.use('/api', requirePasswordChanged);
  const catalog = async () => ({ departments: await db.prepare('SELECT * FROM departments ORDER BY sort_order').all(), owners: await db.prepare('SELECT * FROM owners ORDER BY lower(name)').all() });
  app.get('/api/tracker', async (req, res) => {
    let tasks = await allTasks(db);
    let { departments, owners } = await catalog();
    // Assignees only see the active tasks assigned to their linked owner.
    if (req.user.role === 'assignee') {
      tasks = tasks.filter((task) => task.ownerId === req.user.owner_id && !task.archivedAt);
      owners = owners.filter((item) => item.id === req.user.owner_id);
    }
    res.json({ tasks, departments, owners, today: todayIn(config.timezone), timezone: config.timezone, serverTime: now() });
  });

  async function verifyCatalog(task) {
    if (!await db.prepare('SELECT id FROM departments WHERE id=?').get(task.departmentId)) fail(400, 'Choose an existing department.');
    if (task.ownerId && !await db.prepare('SELECT id FROM owners WHERE id=?').get(task.ownerId)) fail(400, 'Choose an existing person to assign.');
    validateDates(task);
  }
  app.post('/api/tasks', requireAdmin, async (req, res) => {
    const task = taskSchema.parse(req.body);
    await verifyCatalog(task);
    const id = randomUUID();
    await transaction(db, async () => {
      const at = now();
      const order = (await db.prepare('SELECT coalesce(max(sort_order),0)+1 AS next FROM tasks').get()).next;
      await db.prepare(`INSERT INTO tasks (id,title,department_id,workstream,status,priority,owner_id,assigned_by,assigned,due,notes,sort_order,created_at,updated_at,updated_by)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(id, task.title, task.departmentId, task.workstream, task.status, task.priority, task.ownerId || null, task.ownerId ? req.user.id : null, task.assigned, task.due, task.notes, order, at, at, req.user.id);
      await audit(db, req.user, 'created', 'task', id, task.title, null, await getTask(db, id));
    });
    res.status(201).json({ task: await getTask(db, id) });
  });
  app.patch('/api/tasks/:id', requireTaskUpdater, async (req, res) => {
    const assignee = req.user.role === 'assignee';
    const { version, ...patch } = (assignee ? assigneePatchSchema : patchTaskSchema).parse(req.body);
    await transaction(db, async () => {
      const locked = await db.prepare('SELECT assigned_by FROM tasks WHERE id=? FOR UPDATE').get(req.params.id);
      // Recheck the assignee's link in case HR changed their account during this request.
      const actor = assignee ? await db.prepare('SELECT role,owner_id,active FROM users WHERE id=?').get(req.user.id) : null;
      if (assignee && (!actor?.active || actor.role !== 'assignee')) fail(403, 'You do not have access to update tasks.');
      const before = await getTask(db, req.params.id);
      if (!before || (assignee && (before.ownerId !== actor.owner_id || before.archivedAt))) fail(404, 'Task not found.');
      if (version !== before.version) fail(409, 'Someone updated this task. Load the latest task and review it before saving again.');
      if (before.archivedAt) fail(409, 'This task is archived. Restore it before making changes.');
      const next = taskSchema.parse(Object.fromEntries(Object.keys(taskSchema.shape).map((key) => [key, patch[key] ?? before[key]])));
      await verifyCatalog(next);
      // Whoever picks a new assignee becomes the person who assigned the task.
      const assignedBy = next.ownerId === before.ownerId ? locked.assigned_by : next.ownerId ? req.user.id : null;
      await db.prepare(`UPDATE tasks SET title=?,department_id=?,workstream=?,status=?,priority=?,owner_id=?,assigned_by=?,assigned=?,due=?,notes=?,
        updated_at=?,updated_by=?,version=version+1 WHERE id=?`).run(next.title, next.departmentId, next.workstream, next.status, next.priority, next.ownerId || null, assignedBy, next.assigned, next.due, next.notes, now(), req.user.id, req.params.id);
      await audit(db, req.user, 'updated', 'task', before.id, next.title, before, await getTask(db, before.id));
    });
    res.json({ task: await getTask(db, req.params.id) });
  });
  app.delete('/api/tasks/:id', requireAdmin, async (req, res) => {
    const { version } = z.object({ version: versionSchema }).strict().parse(req.body);
    await transaction(db, async () => {
      await db.prepare('SELECT id FROM tasks WHERE id=? FOR UPDATE').get(req.params.id);
      const task = await getTask(db, req.params.id);
      if (!task) fail(404, 'Task not found.');
      if (task.version !== version) fail(409, 'Someone updated this task. Review the latest version before deleting it.');
      await audit(db, req.user, 'deleted', 'task', task.id, task.title, task);
      await db.prepare('DELETE FROM tasks WHERE id=?').run(task.id);
    });
    res.status(204).end();
  });
  // Archiving hides a task from the active list, progress and reports without deleting it.
  for (const [action, archive] of [['archive', true], ['restore', false]]) app.post(`/api/tasks/:id/${action}`, requireAdmin, async (req, res) => {
    const { version } = z.object({ version: versionSchema }).strict().parse(req.body);
    await transaction(db, async () => {
      await db.prepare('SELECT id FROM tasks WHERE id=? FOR UPDATE').get(req.params.id);
      const before = await getTask(db, req.params.id);
      if (!before) fail(404, 'Task not found.');
      if (before.version !== version) fail(409, 'Someone updated this task. Review the latest version and try again.');
      if (Boolean(before.archivedAt) === archive) fail(409, archive ? 'This task is already archived.' : 'This task is not archived.');
      const at = now();
      await db.prepare('UPDATE tasks SET archived_at=?,archived_by=?,updated_at=?,updated_by=?,version=version+1 WHERE id=?').run(archive ? at : null, archive ? req.user.id : null, at, req.user.id, before.id);
      await audit(db, req.user, archive ? 'archived' : 'restored', 'task', before.id, before.title, before, await getTask(db, before.id));
    });
    res.json({ task: await getTask(db, req.params.id) });
  });

  for (const [kind, table, field] of [['departments', 'departments', 'department_id'], ['owners', 'owners', 'owner_id']]) {
    app.post(`/api/${kind}`, requireAdmin, async (req, res) => {
      const { name } = catalogSchema.parse(req.body);
      if (await db.prepare(`SELECT id FROM ${table} WHERE lower(name)=lower(?)`).get(name)) fail(409, 'This name already exists.');
      const item = { id: randomUUID(), name };
      await transaction(db, async () => {
        await db.prepare(`INSERT INTO ${table} (id,name) VALUES (?,?)`).run(item.id, name);
        await audit(db, req.user, 'created', kind, item.id, name, null, item);
      });
      res.status(201).json({ item });
    });
    app.delete(`/api/${kind}/:id`, requireAdmin, async (req, res) => {
      await transaction(db, async () => {
        // Prevent concurrent deletion of the last department.
        if (!db.local) await db.prepare('SELECT pg_advisory_xact_lock(734803)').get();
        const item = await db.prepare(`SELECT * FROM ${table} WHERE id=?`).get(req.params.id);
        if (!item) fail(404, 'Item not found.');
        if (await db.prepare(`SELECT id FROM tasks WHERE ${field}=?`).get(item.id)) fail(409, 'This item is used by tasks, including any archived ones. Reassign those tasks first.');
        if (kind === 'owners' && await db.prepare('SELECT id FROM users WHERE owner_id=?').get(item.id)) fail(409, 'This person is linked to an assignee login. Change that account under Access first.');
        if (kind === 'departments' && (await db.prepare('SELECT count(*) AS count FROM departments').get()).count <= 1) fail(409, 'Keep at least one department.');
        await db.prepare(`DELETE FROM ${table} WHERE id=?`).run(item.id);
        await audit(db, req.user, 'deleted', kind, item.id, item.name, item);
      });
      res.status(204).end();
    });
  }

  // Links an assignee account to an owner, reusing or creating the owner with the person's name when none is chosen.
  async function assigneeOwner(actor, ownerId, name) {
    if (ownerId) {
      if (!await db.prepare('SELECT id FROM owners WHERE id=?').get(ownerId)) fail(400, 'Choose an existing person to link.');
      return ownerId;
    }
    const existing = await db.prepare('SELECT id FROM owners WHERE lower(name)=lower(?)').get(name);
    if (existing) return existing.id;
    const item = { id: randomUUID(), name };
    await db.prepare('INSERT INTO owners (id,name) VALUES (?,?)').run(item.id, name);
    await audit(db, actor, 'created', 'owners', item.id, name, null, item);
    return item.id;
  }

  app.get('/api/users', requireAdmin, async (req, res) => res.json({ users: (await db.prepare('SELECT * FROM users ORDER BY created_at,id').all()).map(publicUser) }));
  app.post('/api/users', requireAdmin, async (req, res) => {
    const { password, ...fields } = createUserSchema.parse(req.body);
    if (await db.prepare('SELECT id FROM users WHERE lower(email)=lower(?)').get(fields.email)) fail(409, 'An account with this email already exists.');
    const hash = await hashPassword(password);
    const id = randomUUID();
    await transaction(db, async () => {
      // Password hashing yields: recheck the actor's access before applying a privileged write.
      const actor = await db.prepare('SELECT * FROM users WHERE id=?').get(req.user.id);
      if (!actor?.active || actor.role !== 'admin') fail(403, 'HR admin access is required.');
      const at = now();
      const ownerId = fields.role === 'assignee' ? await assigneeOwner(actor, fields.ownerId, fields.name) : null;
      await db.prepare(`INSERT INTO users (id,name,email,password_hash,role,owner_id,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)`).run(id, fields.name, fields.email, hash, fields.role, ownerId, at, at);
      await audit(db, actor, 'created', 'user', id, fields.name, null, publicUser(await db.prepare('SELECT * FROM users WHERE id=?').get(id)));
    });
    res.status(201).json({ user: publicUser(await db.prepare('SELECT * FROM users WHERE id=?').get(id)) });
  });
  app.patch('/api/users/:id', requireAdmin, async (req, res) => {
    const patch = patchUserSchema.parse(req.body);
    await transaction(db, async () => {
      if (!db.local) await db.prepare('SELECT pg_advisory_xact_lock(734804)').get();
      const user = await db.prepare('SELECT * FROM users WHERE id=?').get(req.params.id);
      if (!user) fail(404, 'User not found.');
      const role = patch.role ?? user.role;
      const active = patch.active === undefined ? user.active : Number(patch.active);
      if (user.id === req.user.id && (!active || role !== 'admin')) fail(400, 'You cannot remove your own admin access.');
      if (user.role === 'admin' && user.active && (!active || role !== 'admin') && (await db.prepare("SELECT count(*) AS count FROM users WHERE role='admin' AND active=1").get()).count <= 1) fail(409, 'Keep at least one active HR admin.');
      const ownerId = role === 'assignee' ? await assigneeOwner(req.user, patch.ownerId ?? user.owner_id, patch.name ?? user.name) : null;
      await db.prepare('UPDATE users SET name=?,role=?,owner_id=?,active=?,updated_at=? WHERE id=?').run(patch.name ?? user.name, role, ownerId, active, now(), user.id);
      if (role !== user.role || active !== user.active || ownerId !== user.owner_id) await db.prepare('DELETE FROM sessions WHERE user_id=?').run(user.id);
      await audit(db, req.user, 'updated', 'user', user.id, patch.name ?? user.name, publicUser(user), publicUser(await db.prepare('SELECT * FROM users WHERE id=?').get(user.id)));
    });
    res.json({ user: publicUser(await db.prepare('SELECT * FROM users WHERE id=?').get(req.params.id)) });
  });
  app.post('/api/users/:id/password', requireAdmin, async (req, res) => {
    const { password } = z.object({ password: passwordSchema }).strict().parse(req.body);
    if (req.params.id === req.user.id) fail(400, 'Use Change password for your own account.');
    const hash = await hashPassword(password);
    await transaction(db, async () => {
      const actor = await db.prepare('SELECT * FROM users WHERE id=?').get(req.user.id);
      if (!actor?.active || actor.role !== 'admin') fail(403, 'HR admin access is required.');
      const user = await db.prepare('SELECT * FROM users WHERE id=?').get(req.params.id);
      if (!user) fail(404, 'User not found.');
      await db.prepare('UPDATE users SET password_hash=?,must_change_password=1,updated_at=? WHERE id=?').run(hash, now(), user.id);
      await db.prepare('DELETE FROM sessions WHERE user_id=?').run(user.id);
      await audit(db, actor, 'reset password', 'user', user.id, user.name);
    });
    res.status(204).end();
  });
  app.get('/api/audit', requireAdmin, async (req, res) => {
    const before = req.query.before ? z.coerce.number().int().positive().max(2147483647).parse(req.query.before) : 2147483647;
    const rows = await db.prepare('SELECT * FROM audit_log WHERE id<? ORDER BY id DESC LIMIT 51').all(before);
    res.json({ entries: rows.slice(0, 50).map((row) => ({ id: row.id, actor: row.actor_name, action: row.action, entityType: row.entity_type, entityName: row.entity_name, before: row.before_json ? JSON.parse(row.before_json) : null, after: row.after_json ? JSON.parse(row.after_json) : null, createdAt: row.created_at })), hasMore: rows.length > 50 });
  });

  for (const format of ['csv', 'pdf']) app.get(`/api/reports/${format}`, requireReader, async (req, res) => {
    const departmentId = req.query.departmentId;
    if (departmentId && (typeof departmentId !== 'string' || !await db.prepare('SELECT id FROM departments WHERE id=?').get(departmentId))) fail(400, 'Unknown department.');
    const departments = (await catalog()).departments.filter((item) => !departmentId || item.id === departmentId);
    const tasks = (await allTasks(db)).filter((task) => !task.archivedAt && (!departmentId || task.departmentId === departmentId));
    const today = todayIn(config.timezone);
    res.attachment(`fabriq-setup-${today}.${format}`);
    res.type(format === 'csv' ? 'text/csv; charset=utf-8' : 'application/pdf');
    res.send(format === 'csv' ? createCsv(tasks, today) : createPdf(tasks, departments, today, departmentId ? departments[0].name : null));
  });

  app.use('/api', async (req, res) => res.status(404).json({ error: 'API endpoint not found.' }));
  const dist = fileURLToPath(new URL('../dist/', import.meta.url));
  if (existsSync(`${dist}/index.html`)) {
    app.use('/assets', express.static(`${dist}/assets`, { immutable: true, maxAge: '1y' }));
    app.use(express.static(dist, { maxAge: 0, index: false }));
    app.get('/{*path}', async (req, res) => { res.set('Cache-Control', 'no-cache'); res.sendFile(`${dist}/index.html`); });
  }
  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    if (error instanceof z.ZodError) return res.status(400).json({ error: error.issues.map((issue) => `${issue.path.join('.') || 'Input'}: ${issue.message}`).join(' ') });
    if (error.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON.' });
    if (error.type === 'entity.too.large') return res.status(413).json({ error: 'Request is too large.' });
    if (error.code === '23505') return res.status(409).json({ error: 'This name or email already exists.' });
    if (error.code === '23503') return res.status(409).json({ error: 'This item is in use or was changed by another admin. Refresh and try again.' });
    if (error.status) return res.status(error.status).json({ error: error.message });
    console.error('Request failed:', error);
    res.status(500).json({ error: 'Something went wrong. Try again.' });
  });
  return app;
}
