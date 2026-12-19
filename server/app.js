import express from 'express';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { rateLimit, ipKeyGenerator } from 'express-rate-limit';
import { randomUUID, randomBytes, createHash } from 'node:crypto';
import { sendMail } from './mail.js';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { previousWorkday, allTasks, getTask, allDependencies, getDependency, allProjects, leadRoles, allDueChanges, picksFor, publicUser, now, transaction, audit } from './database.js';
import { authenticate, requireAdmin, requireStaff, requireCatalogEditor, requireReader, requireTaskUpdater, requirePasswordChanged, hashPassword, verifyPassword, setSession, clearSession, sessionPayload } from './security.js';
import { taskSchema, createTaskSchema, adminRoleSchema, patchTaskSchema, assigneePatchSchema, versionSchema, requesterPatchSchema, acceptSchema, declineSchema, bauDoneSchema, dueChangeSchema, todayPickSchema, loginSchema, changePasswordSchema, forgotSchema, resetSchema, leadSchema, deleteUserSchema, catalogSchema, projectSchema, dependencySchema, resolveDependencySchema, createUserSchema, patchUserSchema, passwordSchema, signupSchema, profileSchema, validateDates, fail, displayOrderSchema } from './validation.js';
import { todayIn, emailMatchesCompany, companyForEmail } from './config.js';
import { COMPANY_NAMES, WAITING } from '../shared/constants.js';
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
  // Hundreds of colleagues share an office IP, so wrong passwords are counted per account (one person's typos never
  // lock out the office), with a much higher ceiling per IP against anyone guessing across many accounts.
  const ip = (req) => ipKeyGenerator(req.ip || '');
  const account = (req) => `${ip(req)}|${String(req.body?.email || '').trim().toLowerCase()}`;
  const limited = (prefix, windowMs, limit, error, extra = {}) => rateLimit({ store: new RateLimitStore(db, prefix), windowMs, limit, standardHeaders: 'draft-8', legacyHeaders: false, message: { error }, ...extra });
  const loginLimiter = limited('login:', 15 * 60 * 1000, 20, 'Too many sign-in attempts. Try again in 15 minutes.', { skipSuccessfulRequests: true, keyGenerator: account });
  const loginIpLimiter = limited('login-ip:', 15 * 60 * 1000, 300, 'Too many sign-in attempts from this network. Try again in 15 minutes.', { skipSuccessfulRequests: true, keyGenerator: ip });
  const passwordLimiter = limited('password:', 15 * 60 * 1000, 20, 'Too many password attempts. Try again in 15 minutes.', { keyGenerator: (req) => req.user?.id || ip(req) });
  const dummyHash = await hashPassword(randomUUID());
  app.post('/api/auth/login', loginIpLimiter, loginLimiter, async (req, res) => {
    const { email, password, company } = loginSchema.parse(req.body);
    // The person picks their company; their work email has to belong to it. The Super Admin, which shows
    // both companies, signs in without picking one.
    const neutral = company === 'joint';
    if (!neutral && !emailMatchesCompany(email, company, config.companyDomains)) return res.status(400).json({ error: `This isn't a ${COMPANY_NAMES[company]} email. Use your ${COMPANY_NAMES[company]} work email, or choose your other company.` });
    const user = await db.prepare('SELECT * FROM users WHERE lower(email)=lower(?)').get(email);
    const valid = await verifyPassword(password, user?.password_hash || dummyHash);
    if (!user || !user.active || !valid) return res.status(401).json({ error: 'Email or password is incorrect.' });
    // A password reset or account removal during hashing must also invalidate this login.
    const current = await db.prepare('SELECT * FROM users WHERE id=?').get(user.id);
    if (!current?.active || current.password_hash !== user.password_hash) return res.status(401).json({ error: 'Email or password is incorrect.' });
    if (neutral && !['admin', 'display'].includes(current.role)) return res.status(400).json({ error: 'Select your workspace to sign in. Signing in without a workspace is only for Super Admins.' });
    // Their workspace opens in the company they signed in as.
    if (!neutral && current.company !== company) {
      await db.prepare('UPDATE users SET company=?,updated_at=? WHERE id=?').run(company, now(), current.id);
      await audit(db, current, 'set company', 'user', current.id, current.name, { company: current.company }, { company });
      current.company = company;
    }
    res.json(sessionPayload(current, await setSession(db, config, res, current.id, { long: current.role === 'display' })));
  });

  // Anyone with a work email of fabrIQ or MTV creates their own account, then fills their profile once.
  // A whole office may sign up on day one from one IP.
  const signupLimiter = limited('signup:', 60 * 60 * 1000, 10, 'Too many sign-up attempts for this email. Try again in an hour.', { keyGenerator: account });
  const signupIpLimiter = limited('signup-ip:', 60 * 60 * 1000, 1000, 'Too many sign-ups from this network. Try again in an hour.', { keyGenerator: ip });
  app.post('/api/auth/signup', signupIpLimiter, signupLimiter, async (req, res) => {
    const { email, password, company } = signupSchema.parse(req.body);
    // Without the companies' email domains set, anyone could sign up with any email, so the live site stays closed.
    if (config.production && !config.companyDomains?.[company]?.length) fail(403, 'Sign-up isn’t open yet. Ask your admin for access.');
    if (!emailMatchesCompany(email, company, config.companyDomains)) fail(400, `This isn't a ${COMPANY_NAMES[company]} email. Use your ${COMPANY_NAMES[company]} work email, or choose your other company.`);
    if (await db.prepare('SELECT id FROM users WHERE lower(email)=lower(?)').get(email)) fail(409, 'An account with this email already exists. Sign in instead.');
    const hash = await hashPassword(password);
    const id = randomUUID();
    const at = now();
    const name = email.split('@')[0].slice(0, 80);
    // A viewer with no person until their profile is saved; the profile links them and makes them an assignee.
    await db.prepare(`INSERT INTO users (id,name,email,password_hash,role,company,owner_id,must_change_password,profile_done,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(id, name, email, hash, 'viewer', company, null, 0, 0, at, at);
    const user = await db.prepare('SELECT * FROM users WHERE id=?').get(id);
    await audit(db, user, 'signed up', 'user', id, name, null, publicUser(user));
    res.status(201).json(sessionPayload(user, await setSession(db, config, res, id)));
  });

  // Forgot password: a one-time link to the person's work email, valid for 30 minutes. The answer is the same
  // whether or not the email has an account, so the page can't be used to find out who works here.
  const RESET_MINUTES = 30;
  const tokenHash = (token) => createHash('sha256').update(token).digest('hex');
  const forgotLimiter = limited('forgot:', 60 * 60 * 1000, 5, 'Too many reset requests for this email. Try again in an hour.', { keyGenerator: account });
  const forgotIpLimiter = limited('forgot-ip:', 60 * 60 * 1000, 100, 'Too many reset requests from this network. Try again in an hour.', { keyGenerator: ip });
  const resetLimiter = limited('reset:', 15 * 60 * 1000, 30, 'Too many attempts. Try again in 15 minutes.', { keyGenerator: ip });
  const sent = { message: `If that email has an account, a reset link is on its way. It works for ${RESET_MINUTES} minutes. Check spam too.` };
  app.post('/api/auth/forgot', forgotIpLimiter, forgotLimiter, async (req, res) => {
    const { email } = forgotSchema.parse(req.body);
    if (config.production && !config.mail) fail(503, 'Email reset isn’t set up yet. Ask your Super Admin for a temporary password (Access & Logins → Reset password).');
    const user = await db.prepare('SELECT * FROM users WHERE lower(email)=lower(?) AND active=1').get(email);
    if (!user) return res.json(sent);
    const token = randomBytes(32).toString('hex');
    const at = new Date();
    await db.prepare('DELETE FROM password_resets WHERE user_id=? OR expires_at<?').run(user.id, at.toISOString());
    await db.prepare('INSERT INTO password_resets (token_hash,user_id,expires_at,created_at) VALUES (?,?,?,?)').run(tokenHash(token), user.id, new Date(at.getTime() + RESET_MINUTES * 60000).toISOString(), at.toISOString());
    // The token sits after "#", so it never reaches server logs or other sites.
    const link = `${config.appOrigin}/#reset=${token}`;
    const first = (user.name || '').split(' ')[0] || 'there';
    try {
      await sendMail(config, {
        to: user.email,
        subject: 'Reset your fabrIQ Task Tracker password',
        text: `Hi ${first},\n\nSomeone (hopefully you) asked to reset the password for ${user.email} on the fabrIQ & MTV Task Tracker.\n\nSet a new password here (the link works once, for ${RESET_MINUTES} minutes):\n${link}\n\nIf you didn't ask for this, ignore this email. Your password stays the same.\n`,
        html: `<div style="font-family:Arial,sans-serif;font-size:15px;color:#1c2b22;line-height:1.5;max-width:520px"><p>Hi ${escapeHtml(first)},</p><p>Someone (hopefully you) asked to reset the password for <b>${escapeHtml(user.email)}</b> on the fabrIQ &amp; MTV Task Tracker.</p><p><a href="${link}" style="display:inline-block;background:#0b2a6f;color:#fff;text-decoration:none;padding:11px 20px;border-radius:8px;font-weight:600">Set a new password</a></p><p style="color:#5b6b61;font-size:13px">The link works once, for ${RESET_MINUTES} minutes. If you didn't ask for this, ignore this email. Your password stays the same.</p></div>`,
      });
    } catch (error) {
      console.error('Reset email failed:', error.message);
      await db.prepare('DELETE FROM password_resets WHERE user_id=?').run(user.id);
      fail(502, 'We couldn’t send the email just now. Try again in a few minutes, or ask a Super Admin to reset your password.');
    }
    await audit(db, null, 'sent password reset link', 'user', user.id, user.name);
    res.json(sent);
  });
  app.post('/api/auth/reset', resetLimiter, async (req, res) => {
    const { token, password } = resetSchema.parse(req.body);
    const hash = await hashPassword(password);
    const user = await transaction(db, async () => {
      const row = await db.prepare('SELECT * FROM password_resets WHERE token_hash=? FOR UPDATE').get(tokenHash(token));
      if (!row || row.expires_at < now()) fail(400, 'This reset link has expired or was already used. Ask for a new one.');
      const current = await db.prepare('SELECT * FROM users WHERE id=? AND active=1 FOR UPDATE').get(row.user_id);
      if (!current) fail(400, 'This reset link has expired or was already used. Ask for a new one.');
      await db.prepare('UPDATE users SET password_hash=?,must_change_password=0,updated_at=? WHERE id=?').run(hash, now(), current.id);
      await db.prepare('DELETE FROM sessions WHERE user_id=?').run(current.id);
      await db.prepare('DELETE FROM password_resets WHERE user_id=?').run(current.id);
      await audit(db, current, 'reset password by email', 'user', current.id, current.name);
      return current;
    });
    const fresh = await db.prepare('SELECT * FROM users WHERE id=?').get(user.id);
    res.json(sessionPayload(fresh, await setSession(db, config, res, fresh.id, { long: fresh.role === 'display' })));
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
    res.json(sessionPayload(user, await setSession(db, config, res, req.user.id, { long: user.role === 'display' })));
  });

  app.use('/api', requirePasswordChanged);
  // The office display only looks: it reads the board and changes nothing, except the order people present in.
  app.use('/api', (req, res, next) => {
    if (req.user.role !== 'display' || ['GET', 'HEAD', 'OPTIONS'].includes(req.method) || (req.method === 'PUT' && req.path === '/owners/display-order')) return next();
    res.status(403).json({ error: 'The office display is view-only.' });
  });
  async function profileView(userId) {
    const user = await db.prepare('SELECT * FROM users WHERE id=?').get(userId);
    const owner = user.owner_id ? await db.prepare('SELECT name FROM owners WHERE id=?').get(user.owner_id) : null;
    const projects = (await db.prepare('SELECT id,name FROM projects ORDER BY lower(name)').all()).map((p) => ({ id: p.id, name: p.name }));
    const ids = async (table) => user.owner_id ? (await db.prepare(`SELECT project_id FROM ${table} WHERE owner_id=?`).all(user.owner_id)).map((row) => row.project_id) : [];
    return {
      profile: { name: owner?.name || (user.profile_done ? user.name : ''), email: user.email, phone: user.phone || '', company: user.company || 'fabriq', managerEmail: user.manager_email || '' },
      projects, working: await ids('project_members'), leading: await ids('project_leads'), roles: await leadRoles(db),
      leadRoles: user.owner_id ? Object.fromEntries((await db.prepare('SELECT project_id, role_id FROM project_leads WHERE owner_id=?').all(user.owner_id)).map((row) => [row.project_id, row.role_id || 'owner'])) : {},
    };
  }
  app.get('/api/profile', async (req, res) => res.json(await profileView(req.user.id)));
  app.put('/api/profile', async (req, res) => {
    const body = profileSchema.parse(req.body);
    if (body.managerEmail && body.managerEmail === req.user.email.toLowerCase()) fail(400, 'Your manager’s email can’t be your own.');
    if (req.user.role !== 'admin' && !emailMatchesCompany(req.user.email, body.company, config.companyDomains)) fail(400, `Your email isn't a ${COMPANY_NAMES[body.company]} email. Choose your own company.`);
    const leading = [...new Set(body.leading)];
    const working = [...new Set([...body.working, ...leading])];
    await transaction(db, async () => {
      const user = await db.prepare('SELECT * FROM users WHERE id=? FOR UPDATE').get(req.user.id);
      if (!user?.active) fail(403, 'Your account is disabled.');
      // Once set, the manager's email is read-only: it is given at sign-up and isn't changed from My details.
      if (user.profile_done && user.manager_email) body.managerEmail = user.manager_email;
      // The Super Admin keeps only a name: it isn't a person tasks are given to.
      if (user.role === 'admin' && config.superAdminTasks === false) {
        await db.prepare('UPDATE users SET name=?,profile_done=1,updated_at=? WHERE id=?').run(body.name, now(), user.id);
        await audit(db, user, 'updated profile', 'user', user.id, body.name, publicUser(user), publicUser(await db.prepare('SELECT * FROM users WHERE id=?').get(user.id)));
        return;
      }
      for (const id of working) if (!await db.prepare('SELECT id FROM projects WHERE id=?').get(id)) fail(400, 'One of the projects no longer exists. Refresh and choose again.');
      // Each login is its own person: names may repeat, emails don't. A login the Super Admin already linked
      // to a person (with their tasks) keeps that link.
      let ownerId = user.owner_id;
      if (ownerId) await db.prepare('UPDATE owners SET name=? WHERE id=?').run(body.name, ownerId);
      else {
        ownerId = randomUUID();
        await db.prepare('INSERT INTO owners (id,name) VALUES (?,?)').run(ownerId, body.name);
      }
      const role = user.role === 'viewer' ? 'assignee' : user.role;
      const at = now();
      await db.prepare('UPDATE users SET name=?,company=?,manager_email=?,owner_id=?,role=?,profile_done=1,updated_at=? WHERE id=?').run(body.name, body.company, body.managerEmail, ownerId, role, at, user.id);
      await db.prepare('DELETE FROM project_members WHERE owner_id=?').run(ownerId);
      for (const id of working) await db.prepare('INSERT INTO project_members (project_id,owner_id,created_at) VALUES (?,?,?)').run(id, ownerId, at);
      const roleIds = new Set((await leadRoles(db)).map((r) => r.id));
      const roleFor = (id) => { const role = body.leadRoles?.[id] || 'owner'; if (!roleIds.has(role)) fail(400, 'One of the lead roles no longer exists. Refresh and choose again.'); return role; };
      const ledBefore = new Map((await db.prepare('SELECT project_id, role_id FROM project_leads WHERE owner_id=?').all(ownerId)).map((row) => [row.project_id, row.role_id]));
      for (const id of ledBefore.keys()) if (!leading.includes(id)) await db.prepare('DELETE FROM project_leads WHERE project_id=? AND owner_id=?').run(id, ownerId);
      for (const id of leading) {
        const role = roleFor(id);
        if (!ledBefore.has(id)) await db.prepare('INSERT INTO project_leads (project_id,owner_id,role_id,created_by,created_at) VALUES (?,?,?,?,?)').run(id, ownerId, role, user.id, at);
        else if (ledBefore.get(id) !== role) await db.prepare('UPDATE project_leads SET role_id=? WHERE project_id=? AND owner_id=?').run(role, id, ownerId);
      }
      await audit(db, user, user.profile_done ? 'updated profile' : 'completed profile', 'user', user.id, body.name, publicUser(user), publicUser(await db.prepare('SELECT * FROM users WHERE id=?').get(user.id)));
    });
    const user = await db.prepare('SELECT * FROM users WHERE id=?').get(req.user.id);
    res.json({ ...sessionPayload(user, req.user.csrf_token), ...await profileView(user.id) });
  });
  // New sign-ups (and older accounts) fill their profile before anything else.
  app.use('/api', (req, res, next) => {
    if (['admin', 'display'].includes(req.user.role) || req.user.profile_done !== 0) return next();
    res.status(403).json({ error: 'Finish your profile to continue.', code: 'PROFILE_REQUIRED' });
  });
  const catalog = async () => ({ departments: await db.prepare('SELECT * FROM departments ORDER BY sort_order').all(), // Each person's company comes from their login, so the Super Admin can show fabrIQ and MTV side by side.
    owners: (await db.prepare("SELECT o.*, (SELECT u.company FROM users u WHERE u.owner_id=o.id AND u.active=1 ORDER BY u.created_at LIMIT 1) AS company FROM owners o ORDER BY lower(o.name)").all()).map(({ company, display_order: displayOrder, ...owner }) => ({ ...owner, company: company || '', displayOrder: displayOrder ?? null })) });
  const notificationsFor = async (userId) => {
    const items = (await db.prepare('SELECT n.*, t.title AS task_title FROM notifications n LEFT JOIN tasks t ON t.id=n.task_id WHERE n.user_id=? ORDER BY n.created_at DESC LIMIT 40').all(userId))
      .map((n) => ({ id: n.id, taskId: n.task_id || '', kind: n.kind, message: n.message, reason: n.reason, createdAt: n.created_at, read: Boolean(n.read_at) }));
    return { unread: items.filter((item) => !item.read).length, items };
  };
  app.get('/api/notifications', async (req, res) => res.json(await notificationsFor(req.user.id)));
  app.post('/api/notifications/read', async (req, res) => {
    const { ids } = z.object({ ids: z.array(z.uuid()).max(100).optional() }).strict().parse(req.body || {});
    if (ids?.length) for (const id of ids) await db.prepare('UPDATE notifications SET read_at=? WHERE id=? AND user_id=? AND read_at IS NULL').run(now(), id, req.user.id);
    else await db.prepare('UPDATE notifications SET read_at=? WHERE user_id=? AND read_at IS NULL').run(now(), req.user.id);
    res.json(await notificationsFor(req.user.id));
  });
  app.get('/api/tracker', async (req, res) => {
    let tasks = await allTasks(db);
    let { departments, owners } = await catalog();
    let dependencies = await allDependencies(db);
    let dueChanges = await allDueChanges(db);
    const today = todayIn(config.timezone);
    let todayPicks = await picksFor(db, today);
    const [ty, tm, td] = today.split('-').map(Number);
    // "Yesterday" is the last working day: on a Monday, that's Friday.
    const yesterday = previousWorkday(today);
    let yesterdayPicks = await picksFor(db, yesterday);
    let bauLog = await bauLogSince(new Date(Date.UTC(ty, tm - 1, td - 42)).toISOString().slice(0, 10));
    const projects = await allProjects(db);
    // The people who report to the signed-in person, by the manager email on their profile.
    // Each company's totals (people, open, overdue, % done), shown to everyone on the fabrIQ and MTV boxes.
    // Only counts leave the server, so people who see only their own tasks still get the big picture.
    const ownerCompany = new Map(owners.map((owner) => [owner.id, owner.company || '']));
    const companyStats = Object.fromEntries(['fabriq', 'mtv'].map((company) => {
      const counted = tasks.filter((task) => !task.archivedAt && !task.repeat && ownerCompany.get(task.ownerId) === company && (!task.parkedAt || task.status === 'Done'));
      const done = counted.filter((task) => task.status === 'Done').length;
      return [company, { people: owners.filter((owner) => owner.company === company).length, open: counted.length - done, overdue: counted.filter((task) => task.status !== 'Done' && task.due && task.due < today).length, percent: counted.length ? Math.round(done / counted.length * 100) : 0 }];
    }));
    const team = (await db.prepare("SELECT owner_id FROM users WHERE active=1 AND owner_id IS NOT NULL AND manager_email<>'' AND lower(manager_email)=lower(?)").all(req.user.email)).map((row) => row.owner_id);
    // Only HR admins see every task. Everyone else (assignees and viewers) sees the active tasks given to
    // them, the tasks they asked others to do, every task of the projects they lead, what those tasks wait
    // on, and what other people are waiting on them for.
    if (!['admin', 'display', 'coordinator'].includes(req.user.role)) {
      // A login not linked to a person has no tasks of its own (blank never matches blank).
      const me = req.user.owner_id || null;
      const led = new Set(me ? projects.filter((p) => p.leads.some((l) => l.ownerId === me)).map((p) => p.id) : []);
      const reports = new Set(team);
      const onIt = (task, id) => task.ownerId === id || task.partners.some((p) => p.ownerId === id);
      const all = tasks;
      tasks = tasks.filter((task) => (!task.archivedAt && ((me && onIt(task, me)) || task.assignedById === req.user.id || [...reports].some((id) => onIt(task, id)))) || (task.projectId && led.has(task.projectId)));
      // Whoever sees a task also sees its subtasks, whoever they're given to.
      const seen = new Set(tasks.map((task) => task.id));
      tasks = [...tasks, ...all.filter((task) => task.parentId && seen.has(task.parentId) && !seen.has(task.id) && !task.archivedAt)];
      const mine = new Set(tasks.map((task) => task.id));
      dependencies = dependencies.filter((item) => mine.has(item.taskId) || (me && item.waitingOnId === me));
      dueChanges = dueChanges.filter((item) => mine.has(item.taskId));
      todayPicks = todayPicks.filter((item) => mine.has(item.taskId));
      yesterdayPicks = yesterdayPicks.filter((item) => mine.has(item.taskId));
      bauLog = bauLog.filter((item) => mine.has(item.taskId));
    }
    res.json({ tasks, departments, owners, dependencies, dueChanges, todayPicks, yesterdayPicks, bauLog, projects, companyStats, leadRoles: await leadRoles(db), team, superAdminTasks: true, notifications: await notificationsFor(req.user.id), today, timezone: config.timezone, serverTime: now() });
  });

  async function verifyCatalog(task) {
    if (!await db.prepare('SELECT id FROM departments WHERE id=?').get(task.departmentId)) fail(400, 'Choose an existing department.');
    if (task.ownerId && !await db.prepare('SELECT id FROM owners WHERE id=?').get(task.ownerId)) fail(400, 'Choose an existing person to assign.');
    for (const id of task.partners || []) if (!await db.prepare('SELECT id FROM owners WHERE id=?').get(id)) fail(400, 'Choose existing people to share the task with.');
    validateDates(task);
  }
  // What the signed-in person may do: HR admins everything; a project's leads run that project's tasks;
  // anyone linked to a person can ask anyone to do something, and updates the tasks given to them.
  async function access(req) {
    const actor = await db.prepare('SELECT role,owner_id,active FROM users WHERE id=?').get(req.user.id);
    if (!actor?.active) fail(403, 'Your account is disabled.');
    const leads = actor.owner_id ? new Set((await db.prepare('SELECT project_id FROM project_leads WHERE owner_id=?').all(actor.owner_id)).map((row) => row.project_id)) : new Set();
    // Admins run every task like a Super Admin; only deleting stays with Super Admins.
    return { admin: actor.role === 'admin', staff: ['admin', 'coordinator'].includes(actor.role), ownerId: actor.owner_id || '', leads, userId: req.user.id };
  }
  const manages = (who, task) => who.staff || Boolean(task.projectId && who.leads.has(task.projectId));
  // Subtasks: never due after their main task, and the main task is done only once every subtask is.
  const niceDate = (value) => new Date(`${value}T12:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  async function checkSubtaskDue(parentId, due) {
    if (!parentId || !due) return;
    const parent = await db.prepare('SELECT due FROM tasks WHERE id=?').get(parentId);
    if (parent?.due && due > parent.due) fail(400, `A subtask can’t be due after its main task (${niceDate(parent.due)}). Pick an earlier date, or move the main task’s date first.`);
  }
  async function checkParentDue(taskId, due) {
    if (!due) return;
    const row = await db.prepare("SELECT max(due) AS latest FROM tasks WHERE parent_id=? AND archived_at IS NULL AND status<>'Done' AND due<>''").get(taskId);
    if (row?.latest && due < row.latest) fail(400, `Its subtasks are due as late as ${niceDate(row.latest)}. Move those dates first, or pick a later date.`);
  }
  async function openSubtasks(taskId) {
    const row = await db.prepare("SELECT count(*) AS total, sum(CASE WHEN status='Done' THEN 0 ELSE 1 END) AS open FROM tasks WHERE parent_id=? AND archived_at IS NULL").get(taskId);
    return { total: Number(row?.total || 0), open: Number(row?.open || 0) };
  }
  // Keeps a main task in step with its subtasks: done when the last one is done, reopened when one reopens.
  const NEED_DATES = 'Add a start date and a due date before marking this Completed.';
  async function syncParent(req, parentId) {
    if (!parentId) return;
    const parent = await getTask(db, parentId);
    if (!parent || parent.archivedAt) return;
    const { total, open } = await openSubtasks(parentId);
    if (!total) return;
    const status = !open && parent.status !== 'Done' ? 'Done' : open && parent.status === 'Done' ? 'In progress' : null;
    if (!status) return;
    await db.prepare('UPDATE tasks SET status=?,completed_at=?,updated_at=?,updated_by=?,version=version+1 WHERE id=?').run(status, status === 'Done' ? now() : null, now(), req.user.id, parent.id);
    await audit(db, req.user, status === 'Done' ? 'completed (all subtasks done)' : 'reopened (a subtask is open)', 'task', parent.id, parent.title, { status: parent.status }, { status });
  }
  // The person a task was given to, or someone sharing it with them.
  const doing = (who, task) => Boolean(who.ownerId) && (task.ownerId === who.ownerId || (task.partners || []).some((p) => p.ownerId === who.ownerId));
  // Saves who shares a task: never the person it's given to, each person once.
  async function setPartners(req, taskId, ownerId, ids) {
    const wanted = [...new Set(ids)].filter((id) => id && id !== ownerId);
    const current = (await db.prepare('SELECT owner_id FROM task_partners WHERE task_id=?').all(taskId)).map((row) => row.owner_id);
    for (const id of current) if (!wanted.includes(id)) await db.prepare('DELETE FROM task_partners WHERE task_id=? AND owner_id=?').run(taskId, id);
    // Someone added by another person answers for themselves; adding yourself counts as accepting.
    for (const id of wanted) if (!current.includes(id)) await db.prepare('INSERT INTO task_partners (task_id,owner_id,added_by,added_at,acceptance) VALUES (?,?,?,?,?)').run(taskId, id, req.user.id, now(), id === req.user.owner_id ? 'accepted' : 'pending');
  }
  // How the signed-in person answered a task they're on: the person it was given to, or someone sharing it.
  const myPart = (who, task) => {
    if (!who.ownerId) return null;
    if (task.ownerId === who.ownerId) return { owner: true, acceptance: task.acceptance, due: task.due, dueTime: task.dueTime, declineReason: task.declineReason };
    const partner = (task.partners || []).find((p) => p.ownerId === who.ownerId);
    return partner ? { owner: false, ...partner } : null;
  };
  // A reason (declining, stepping out, moving a date) goes to whoever gave the task and the person's manager.
  // Admins see it in the activity log; they aren't notified.
  async function notifyReason(req, task, { kind, message, reason }) {
    const actor = await db.prepare('SELECT id, manager_email FROM users WHERE id=?').get(req.user.id);
    const ids = new Set();
    if (task.assignedById && task.assignedById !== req.user.id) ids.add(task.assignedById);
    if (actor?.manager_email) for (const row of await db.prepare('SELECT id FROM users WHERE active=1 AND lower(email)=lower(?)').all(actor.manager_email)) if (row.id !== req.user.id) ids.add(row.id);
    req.mailQueue ||= [];
    for (const id of ids) {
      await db.prepare('INSERT INTO notifications (id,user_id,task_id,kind,message,reason,created_at) VALUES (?,?,?,?,?,?,?)').run(randomUUID(), id, task.id, kind, message, reason || '', now());
      const user = await db.prepare('SELECT email, name FROM users WHERE id=?').get(id);
      if (user?.email) req.mailQueue.push({ to: user.email, subject: message, text: `Hi ${(user.name || '').split(' ')[0] || 'there'},\n\n${message}.\n${reason ? `Reason: ${reason}\n` : ''}\nOpen the task tracker: ${config.appOrigin}\n` });
    }
  }
  // Emails go after the change is saved; a failed email never undoes it (the bell still shows it).
  async function flushMail(req) {
    for (const mail of req.mailQueue || []) {
      try { await sendMail(config, mail); } catch (error) { console.error('Notification email failed:', error.message); }
    }
    req.mailQueue = [];
  }
  // Finds a project by name (ignoring case and spacing); no name means no project. Only HR admins may start
  // a project by naming it on a task; everyone else starts projects under Project leads.
  async function projectFor(who, name, { create }) {
    if (!name.trim()) return null;
    const existing = await db.prepare('SELECT * FROM projects WHERE lower(name)=lower(?)').get(name.trim());
    if (existing) return existing;
    if (!create) fail(403, 'Choose an existing project. New projects are started under Project leads.');
    const project = { id: randomUUID(), name: name.trim() };
    await db.prepare('INSERT INTO projects (id,name,created_by,created_at) VALUES (?,?,?,?)').run(project.id, project.name, who.userId, now());
    return project;
  }
  // A task given to someone else waits for them to accept it; a task you give yourself (or nobody) doesn't.
  // Which days a BAU task comes back on. Days are YYYY-MM-DD in the office's timezone.
  const bauOn = (repeat, day) => { const weekday = new Date(`${day}T00:00:00Z`).getUTCDay(); return repeat === 'daily' || (repeat === 'mon-sat' && weekday !== 0) || (repeat === 'weekdays' && weekday !== 0 && weekday !== 6); };
  const bauLogSince = async (day) => (await db.prepare('SELECT task_id,owner_id,day FROM bau_log WHERE day>=? ORDER BY day').all(day)).map((row) => ({ taskId: row.task_id, ownerId: row.owner_id, day: row.day }));
  const acceptanceFor = (who, ownerId) => ownerId && ownerId !== who.ownerId ? 'pending' : 'accepted';

  app.post('/api/tasks', async (req, res) => {
    const pre = await access(req);
    if (!pre.admin && !pre.ownerId) fail(403, 'Your account isn’t linked to a person yet, so you can’t give out tasks. Ask your HR admin to link it.');
    const { parentId, parked, ...task } = createTaskSchema.parse(req.body);
    const id = randomUUID();
    await transaction(db, async () => {
      const who = await access(req);
      if (!who.admin && !who.ownerId) fail(403, 'Your account isn’t linked to a person yet, so you can’t give out tasks.');
      let project;
      if (parentId && task.repeat) fail(400, 'A subtask can’t be BAU. Make it its own task.');
      if (parentId) {
        await db.prepare('SELECT id FROM tasks WHERE id=? FOR UPDATE').get(parentId);
        const parent = await getTask(db, parentId);
        if (!parent || parent.archivedAt) fail(404, 'The main task is no longer available.');
        if (parent.parentId) fail(400, 'A subtask can’t have subtasks of its own.');
        if (!manages(who, parent) && !doing(who, parent) && parent.assignedById !== who.userId) fail(403, 'Only the people doing this task, whoever gave it, its project’s owners and Admins can add subtasks.');
        if (parent.status === 'Done') fail(409, 'This task is done. Reopen it to add subtasks.');
        // A subtask stays in its main task's project.
        project = parent.projectId ? { id: parent.projectId, name: parent.workstream } : null;
        await checkSubtaskDue(parentId, task.due);
      } else project = await projectFor(who, task.workstream, { create: who.staff });
      const manager = who.staff || Boolean(project && who.leads.has(project.id));
      if (!manager && !task.ownerId) fail(400, 'Choose who should do this.');
      // Whoever adds the task chooses its starting status; a request still to be accepted can't start as done.
      if (!manager && task.status === 'Done' && task.ownerId && task.ownerId !== req.user.owner_id) fail(400, 'They haven’t accepted this task yet, so it can’t start as Completed.');
      if (task.status === 'Done' && !task.repeat && (!task.assigned || !task.due)) fail(400, NEED_DATES);
      if (parked && task.status === 'Done') fail(400, 'A completed task can’t be parked.');
      if (task.status === WAITING) fail(400, 'Add the task first, then say who it’s waiting on. It becomes “Dependent on others” by itself.');
      task.workstream = project?.name || '';
      await verifyCatalog(task);
      const at = now();
      const order = (await db.prepare('SELECT coalesce(max(sort_order),0)+1 AS next FROM tasks').get()).next;
      await db.prepare(`INSERT INTO tasks (id,title,department_id,workstream,status,priority,owner_id,assigned_by,assigned,due,notes,sort_order,created_at,updated_at,updated_by,project_id,acceptance,parent_id,repeat,completed_at,parked_at,parked_by)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(id, task.title, task.departmentId, task.workstream, task.status, task.priority, task.ownerId || null, task.ownerId ? req.user.id : null, task.assigned, task.due, task.notes, order, at, at, req.user.id, project?.id || null, acceptanceFor(who, task.ownerId), parentId || null, task.repeat || '', task.status === 'Done' ? at : null, parked ? at : null, parked ? req.user.id : null);
      await setPartners(req, id, task.ownerId, task.partners);
      await audit(db, req.user, parentId ? 'created subtask' : 'created', 'task', id, task.title, null, await getTask(db, id));
      await syncParent(req, parentId);
    });
    res.status(201).json({ task: await getTask(db, id) });
  });

  app.patch('/api/tasks/:id', async (req, res) => {
    await transaction(db, async () => {
      const locked = await db.prepare('SELECT assigned_by FROM tasks WHERE id=? FOR UPDATE').get(req.params.id);
      // Rechecked inside the transaction in case HR changed the account or its projects during this request.
      const who = await access(req);
      const before = await getTask(db, req.params.id);
      if (!before) fail(404, 'Task not found.');
      const manager = manages(who, before);
      const mine = doing(who, before);
      // Whoever asked can keep shaping the ask until it's accepted, and always on a task they gave themselves.
      const asker = before.assignedById === who.userId && (before.acceptance !== 'accepted' || mine);
      if (!manager && !mine && !asker) fail(req.user.role === 'viewer' ? 403 : 404, req.user.role === 'viewer' ? 'You do not have access to update tasks.' : 'Task not found.');
      if (!manager && before.archivedAt) fail(404, 'Task not found.');
      const schema = manager ? patchTaskSchema : asker ? requesterPatchSchema.extend({ status: taskSchema.shape.status.optional() }) : assigneePatchSchema;
      const { version, dueReason, ...patch } = schema.parse(req.body);
      // Doing a task lets you fill in dates it never had, to finish it; moving a date that's set goes through its own step.
      if (schema === assigneePatchSchema && (patch.assigned !== undefined || patch.due !== undefined) && (patch.status !== 'Done' || (before.assigned && patch.assigned !== undefined && patch.assigned !== before.assigned) || (before.due && patch.due !== undefined && patch.due !== before.due))) fail(400, 'You can only add missing dates when you complete this task.');
      // A partial update (e.g. only the status) leaves the people sharing the task alone.
      if (req.body?.partners === undefined) delete patch.partners;
      if (req.body?.repeat === undefined) delete patch.repeat;
      // The start date is set by whoever is doing the task (or its managers), not by the person asking.
      if (!manager && !mine) delete patch.assigned;
      if (version !== before.version) fail(409, 'Someone updated this task. Load the latest task and review it before saving again.');
      if (before.archivedAt) fail(409, 'This task is archived. Restore it before making changes.');
      const answer = mine ? myPart(who, before).acceptance : before.acceptance;
      if (!manager && patch.status !== undefined && patch.status !== before.status && answer !== 'accepted' && !(asker && mine)) fail(409, answer === 'pending' ? 'Accept this task before updating its status.' : 'This task was declined. Accept it before updating its status.');
      const was = { ...before, partners: before.partners.map((p) => p.ownerId) };
      const next = taskSchema.parse(Object.fromEntries(Object.keys(taskSchema.shape).map((key) => [key, patch[key] ?? was[key]])));
      if (next.status === WAITING && before.status !== WAITING && !await db.prepare('SELECT id FROM task_dependencies WHERE task_id=? AND resolved_at IS NULL').get(before.id)) fail(400, 'Add who this task is waiting on, and it becomes “Awaiting Dependencies” by itself.');
      // Moving a task to another project: leads may only move it into projects they also lead.
      // A subtask stays in its main task's project.
      const project = before.parentId ? (before.projectId ? { id: before.projectId, name: before.workstream } : null) : await projectFor(who, next.workstream, { create: who.staff });
      if (manager && !who.staff && (project?.id || '') !== before.projectId && !(project && who.leads.has(project.id))) fail(403, 'You can only move tasks into projects you lead.');
      next.workstream = project?.name || '';
      await verifyCatalog(next);
      if (next.due !== before.due) { await checkSubtaskDue(before.parentId, next.due); await checkParentDue(before.id, next.due); }
      if (next.status === 'Done' && before.status !== 'Done') {
        const subs = await openSubtasks(before.id);
        if (subs.open) fail(409, `Finish its subtasks first: ${subs.open} of ${subs.total} still open. The task is marked done by itself when the last one is.`);
        if (!next.repeat && (!next.assigned || !next.due)) fail(400, NEED_DATES);
      }
      // Giving the task to someone new sends it to them to accept; the person who did that is now the asker.
      const reassigned = next.ownerId !== before.ownerId;
      const repartnered = [...new Set(next.partners || was.partners)].sort().join() !== [...was.partners].sort().join();
      const assignedBy = reassigned ? (next.ownerId ? req.user.id : null) : locked.assigned_by;
      const acceptance = reassigned ? acceptanceFor(who, next.ownerId) : before.acceptance;
      // Once someone has committed to a date, it only moves with a reason, and every move is counted.
      const committed = before.acceptance === 'accepted' && !reassigned && before.due && next.due !== before.due;
      if (committed && !next.due && !next.repeat) fail(400, 'A due date can’t be removed once it’s set. Choose a new date instead.');
      if (committed && !dueReason) fail(400, 'Give a reason for changing the committed date.');
      if (next.repeat && before.parentId) fail(400, 'A subtask can’t be BAU. Make it its own task.');
      await db.prepare(`UPDATE tasks SET title=?,department_id=?,workstream=?,status=?,priority=?,owner_id=?,assigned_by=?,assigned=?,due=?,notes=?,
        updated_at=?,updated_by=?,version=version+1,project_id=?,acceptance=?,decline_reason=?,responded_at=?,due_changes=due_changes+?,repeat=?,completed_at=? WHERE id=?`).run(next.title, next.departmentId, next.workstream, next.status, next.priority, next.ownerId || null, assignedBy, next.assigned, next.due, next.notes, now(), req.user.id, project?.id || null,
        acceptance, reassigned ? '' : before.declineReason, reassigned ? null : before.respondedAt || null, committed ? 1 : 0, next.repeat || '', next.status === 'Done' ? (before.status === 'Done' ? before.completedAt || now() : now()) : null, req.params.id);
      if (committed) {
        await recordDueChange(req, before, next.due, before.dueTime, dueReason);
        await notifyReason(req, before, { kind: 'date', message: next.due ? `${req.user.name} moved the date of “${next.title}” to ${niceDate(next.due)}` : `${req.user.name} made “${next.title}” a BAU task, so it has no due date`, reason: dueReason });
      }
      if (patch.partners !== undefined || reassigned) await setPartners(req, before.id, next.ownerId, next.partners);
      if (next.status === WAITING && before.status !== WAITING) await db.prepare('UPDATE tasks SET status_before_wait=? WHERE id=?').run(before.status, before.id);
      await audit(db, req.user, reassigned && next.ownerId ? 'assigned' : 'updated', 'task', before.id, next.title, before, await getTask(db, before.id));
      if (next.status !== before.status) await syncParent(req, before.parentId);
    });
    await flushMail(req);
    res.json({ task: await getTask(db, req.params.id) });
  });

  async function recordDueChange(req, before, due, dueTime, reason) {
    const overdue = Boolean(before.due && before.due < todayIn(config.timezone) && before.status !== 'Done');
    await db.prepare('INSERT INTO task_due_changes (id,task_id,old_due,old_time,new_due,new_time,reason,overdue,changed_by,changed_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
      .run(randomUUID(), before.id, before.due, before.dueTime, due, dueTime, reason, overdue ? 1 : 0, req.user.id, now());
  }
  // Everyone a task was given to answers it for themselves: the person it's for and anyone sharing it.
  // Each accepts with the date (and time) they'll finish by and can start straight away, or declines with a reason.
  async function receiverTask(req, id, version) {
    const who = await access(req);
    const task = await getTask(db, id);
    if (!task || task.archivedAt) fail(404, 'Task not found.');
    const part = myPart(who, task);
    if (!part) fail(403, 'Only the people this task was given to can answer it.');
    if (task.version !== version) fail(409, 'Someone updated this task. Load the latest task and review it before answering.');
    return { who, task, part };
  }
  const setPartner = (taskId, ownerId, fields) => db.prepare(`UPDATE task_partners SET ${Object.keys(fields).map((key) => `${key}=?`).join(',')} WHERE task_id=? AND owner_id=?`).run(...Object.values(fields), taskId, ownerId);
  const touch = (req, taskId) => db.prepare('UPDATE tasks SET updated_at=?,updated_by=?,version=version+1 WHERE id=?').run(now(), req.user.id, taskId);
  app.post('/api/tasks/:id/accept', async (req, res) => {
    const { start, due, dueTime, version } = acceptSchema.parse(req.body);
    await transaction(db, async () => {
      await db.prepare('SELECT id FROM tasks WHERE id=? FOR UPDATE').get(req.params.id);
      const { who, task, part } = await receiverTask(req, req.params.id, version);
      if (part.acceptance === 'accepted') fail(409, 'You’ve already accepted this task.');
      // BAU has no end date: it just comes back every day.
      if (!due && !task.repeat) fail(400, 'Choose the date you’ll finish by.');
      // Every accepted task has a start date: the one chosen, else the one it was given, else today
      // (or the due date, if that has already passed).
      const today = todayIn(config.timezone);
      const assigned = part.owner ? start || task.assigned || (due && due < today ? due : today) : task.assigned;
      validateDates({ assigned, due });
      await checkSubtaskDue(task.parentId, due);
      if (part.owner) {
        await checkParentDue(task.id, due);
        await db.prepare(`UPDATE tasks SET acceptance='accepted',assigned=?,due=?,due_time=?,decline_reason='',responded_at=?,updated_at=?,updated_by=?,version=version+1 WHERE id=?`).run(assigned, due, dueTime, now(), now(), req.user.id, task.id);
      } else {
        await setPartner(task.id, who.ownerId, { acceptance: 'accepted', due, due_time: dueTime, decline_reason: '', responded_at: now() });
        await touch(req, task.id);
      }
      await audit(db, req.user, part.owner ? 'accepted' : 'accepted (shared task)', 'task', task.id, task.title, task, await getTask(db, task.id));
      // Whoever asked hears back in their bell, and sees it when the date is later than they asked for.
      if (task.assignedById && task.assignedById !== req.user.id) {
        const late = task.due && due > task.due ? ` (you asked for ${niceDate(task.due)})` : '';
        await db.prepare('INSERT INTO notifications (id,user_id,task_id,kind,message,reason,created_at) VALUES (?,?,?,?,?,?,?)').run(randomUUID(), task.assignedById, task.id, 'accepted', `${req.user.name} accepted “${task.title}”${due ? ` and will finish by ${niceDate(due)}${late}` : ''}`, '', now());
      }
    });
    res.json({ task: await getTask(db, req.params.id) });
  });
  app.post('/api/tasks/:id/decline', async (req, res) => {
    const { reason, version } = declineSchema.parse(req.body);
    await transaction(db, async () => {
      await db.prepare('SELECT id FROM tasks WHERE id=? FOR UPDATE').get(req.params.id);
      const { who, task, part } = await receiverTask(req, req.params.id, version);
      if (part.acceptance !== 'pending') fail(409, part.acceptance === 'accepted' ? 'You’ve already accepted this task. Use “Step out” and give a reason instead.' : 'You’ve already declined this task.');
      if (part.owner) await db.prepare(`UPDATE tasks SET acceptance='declined',decline_reason=?,responded_at=?,updated_at=?,updated_by=?,version=version+1 WHERE id=?`).run(reason, now(), now(), req.user.id, task.id);
      else { await setPartner(task.id, who.ownerId, { acceptance: 'declined', decline_reason: reason, responded_at: now() }); await touch(req, task.id); }
      await audit(db, req.user, 'declined', 'task', task.id, task.title, task, await getTask(db, task.id));
      await notifyReason(req, task, { kind: 'declined', message: `${req.user.name} declined “${task.title}”`, reason });
    });
    await flushMail(req);
    res.json({ task: await getTask(db, req.params.id) });
  });
  // Someone who accepted can step out later (they can't do it, or not in time), always with a reason.
  app.post('/api/tasks/:id/withdraw', async (req, res) => {
    const { reason, version } = declineSchema.parse(req.body);
    await transaction(db, async () => {
      await db.prepare('SELECT id FROM tasks WHERE id=? FOR UPDATE').get(req.params.id);
      const { who, task, part } = await receiverTask(req, req.params.id, version);
      if (part.acceptance !== 'accepted') fail(409, 'You haven’t accepted this task.');
      if (task.status === 'Done') fail(409, 'This task is done.');
      if (part.owner) await db.prepare(`UPDATE tasks SET acceptance='declined',decline_reason=?,responded_at=?,updated_at=?,updated_by=?,version=version+1 WHERE id=?`).run(reason, now(), now(), req.user.id, task.id);
      else { await setPartner(task.id, who.ownerId, { acceptance: 'declined', decline_reason: reason, responded_at: now() }); await touch(req, task.id); }
      await db.prepare('DELETE FROM daily_picks WHERE task_id=? AND owner_id=?').run(task.id, who.ownerId);
      await audit(db, req.user, 'stepped out', 'task', task.id, task.title, task, await getTask(db, task.id));
      await notifyReason(req, task, { kind: 'withdrew', message: `${req.user.name} stepped out of “${task.title}”`, reason });
    });
    await flushMail(req);
    res.json({ task: await getTask(db, req.params.id) });
  });
  // Whoever gave the task (or its managers) asks someone who declined to look at it again.
  app.post('/api/tasks/:id/people/:ownerId/reask', async (req, res) => {
    const { version } = z.object({ version: versionSchema }).strict().parse(req.body);
    await transaction(db, async () => {
      await db.prepare('SELECT id FROM tasks WHERE id=? FOR UPDATE').get(req.params.id);
      const who = await access(req);
      const task = await getTask(db, req.params.id);
      if (!task || task.archivedAt) fail(404, 'Task not found.');
      if (task.assignedById !== who.userId && !manages(who, task)) fail(403, 'Only whoever gave this task, its project’s leads and Admins can ask again.');
      if (task.version !== version) fail(409, 'Someone updated this task. Load the latest task and try again.');
      const target = req.params.ownerId;
      if (task.ownerId === target) {
        if (task.acceptance !== 'declined') fail(409, 'They haven’t declined this task.');
        await db.prepare(`UPDATE tasks SET acceptance='pending',decline_reason='',responded_at=NULL,updated_at=?,updated_by=?,version=version+1 WHERE id=?`).run(now(), req.user.id, task.id);
      } else {
        const partner = task.partners.find((p) => p.ownerId === target);
        if (!partner) fail(404, 'This person isn’t on this task.');
        if (partner.acceptance !== 'declined') fail(409, 'They haven’t declined this task.');
        await setPartner(task.id, target, { acceptance: 'pending', decline_reason: '', responded_at: null });
        await touch(req, task.id);
      }
      await audit(db, req.user, 'asked again', 'task', task.id, task.title, task, await getTask(db, task.id));
    });
    res.json({ task: await getTask(db, req.params.id) });
  });
  // The daily to-do list: you pick which of your own tasks you're doing today (or take one off).
  // Your project leads and HR see the picks; nobody picks for someone else.
  app.post('/api/tasks/:id/today', async (req, res) => {
    const { picked } = todayPickSchema.parse(req.body);
    const day = todayIn(config.timezone);
    await transaction(db, async () => {
      const who = await access(req);
      const task = await getTask(db, req.params.id);
      if (!task || (task.archivedAt && picked)) fail(404, 'Task not found.');
      if (!doing(who, task)) fail(403, 'You can only plan your own day, with tasks given to you.');
      if (picked) {
        if (myPart(who, task)?.acceptance !== 'accepted') fail(409, 'Accept this task before planning it for today.');
        if (task.status === 'Done') fail(409, 'This task is already done.');
        if (task.parkedAt) fail(409, 'This task is parked for later. Unpark it to plan it for today.');
        if (await db.prepare('SELECT 1 AS x FROM daily_picks WHERE day=? AND owner_id=? AND task_id=?').get(day, who.ownerId, task.id)) return;
        await db.prepare('INSERT INTO daily_picks (day,owner_id,task_id,picked_by,picked_at) VALUES (?,?,?,?,?)').run(day, who.ownerId, task.id, req.user.id, now());
        await audit(db, req.user, 'picked for today', 'task', task.id, task.title, null, { day });
      } else {
        if (!await db.prepare('SELECT 1 AS x FROM daily_picks WHERE day=? AND owner_id=? AND task_id=?').get(day, who.ownerId, task.id)) return;
        await db.prepare('DELETE FROM daily_picks WHERE day=? AND owner_id=? AND task_id=?').run(day, who.ownerId, task.id);
        await audit(db, req.user, 'removed from today', 'task', task.id, task.title, { day }, null);
      }
    });
    res.json({ todayPicks: (await picksFor(db, day)).filter((item) => item.ownerId === req.user.owner_id), day });
  });

  // BAU: tick a recurring task off for today (or untick it). Only the people doing it, only on its days.
  app.post('/api/tasks/:id/bau', async (req, res) => {
    const { done } = bauDoneSchema.parse(req.body);
    const day = todayIn(config.timezone);
    await transaction(db, async () => {
      const who = await access(req);
      const task = await getTask(db, req.params.id);
      if (!task || task.archivedAt) fail(404, 'Task not found.');
      if (!task.repeat) fail(400, 'This isn’t a BAU task.');
      if (!doing(who, task)) fail(403, 'Only the people doing this BAU task can tick it off.');
      if (myPart(who, task)?.acceptance !== 'accepted') fail(409, 'Accept this task first.');
      if (task.status === 'Done' || task.parkedAt) fail(409, 'This BAU task is stopped. Bring it back to tick it off.');
      if (!bauOn(task.repeat, day)) fail(409, 'This BAU task doesn’t repeat today.');
      const had = await db.prepare('SELECT 1 AS x FROM bau_log WHERE task_id=? AND owner_id=? AND day=?').get(task.id, who.ownerId, day);
      if (done && !had) {
        await db.prepare('INSERT INTO bau_log (task_id,owner_id,day,done_by,done_at) VALUES (?,?,?,?,?)').run(task.id, who.ownerId, day, req.user.id, now());
        await audit(db, req.user, 'did BAU for today', 'task', task.id, task.title, null, { day });
      } else if (!done && had) {
        await db.prepare('DELETE FROM bau_log WHERE task_id=? AND owner_id=? AND day=?').run(task.id, who.ownerId, day);
        await audit(db, req.user, 'unticked BAU for today', 'task', task.id, task.title, { day }, null);
      }
    });
    res.json({ bauLog: (await bauLogSince(day)).filter((item) => item.ownerId === req.user.owner_id), day });
  });

  // Moving a committed date: the person doing it or the project's managers, always with a reason.
  app.post('/api/tasks/:id/due', async (req, res) => {
    const { due, dueTime, reason, version } = dueChangeSchema.parse(req.body);
    await transaction(db, async () => {
      await db.prepare('SELECT id FROM tasks WHERE id=? FOR UPDATE').get(req.params.id);
      const who = await access(req);
      const task = await getTask(db, req.params.id);
      if (!task || task.archivedAt) fail(404, 'Task not found.');
      if (!manages(who, task) && !doing(who, task)) fail(403, 'Only the people doing this task or its project’s leads can move its date.');
      if (task.version !== version) fail(409, 'Someone updated this task. Load the latest task and review it before saving again.');
      if (task.status === 'Done') fail(409, 'This task is done.');
      validateDates({ assigned: task.assigned, due });
      await checkSubtaskDue(task.parentId, due);
      const part = myPart(who, task);
      // Someone sharing the task moves their own date; the person it's for and its managers move the task's.
      if (part && !part.owner && !manages(who, task)) {
        if (part.acceptance !== 'accepted') fail(409, 'Accept this task first.');
        if (due === part.due && dueTime === part.dueTime) fail(400, 'Choose a different date or time.');
        await setPartner(task.id, who.ownerId, { due, due_time: dueTime });
        await db.prepare('UPDATE tasks SET due_changes=due_changes+1,updated_at=?,updated_by=?,version=version+1 WHERE id=?').run(now(), req.user.id, task.id);
        await recordDueChange(req, { ...task, due: part.due, dueTime: part.dueTime }, due, dueTime, reason);
        await audit(db, req.user, 'changed their date', 'task', task.id, task.title, { due: part.due, dueTime: part.dueTime }, { due, dueTime, reason });
      } else {
        if (task.acceptance !== 'accepted') fail(409, 'This task hasn’t been accepted yet.');
        if (due === task.due && dueTime === task.dueTime) fail(400, 'Choose a different date or time.');
        await checkParentDue(task.id, due);
        await db.prepare('UPDATE tasks SET due=?,due_time=?,due_changes=due_changes+1,updated_at=?,updated_by=?,version=version+1 WHERE id=?').run(due, dueTime, now(), req.user.id, task.id);
        await recordDueChange(req, task, due, dueTime, reason);
        await audit(db, req.user, 'changed due date', 'task', task.id, task.title, { due: task.due, dueTime: task.dueTime }, { due, dueTime, reason });
      }
      await notifyReason(req, task, { kind: 'date', message: `${req.user.name} moved the date of “${task.title}” to ${niceDate(due)}`, reason });
    });
    await flushMail(req);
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
      // Its subtasks go with it; each is logged too.
      for (const sub of (await allTasks(db)).filter((item) => item.parentId === task.id)) await audit(db, req.user, 'deleted (with its main task)', 'task', sub.id, sub.title, sub);
      await db.prepare('DELETE FROM tasks WHERE id=?').run(task.id);
      await syncParent(req, task.parentId);
    });
    res.status(204).end();
  });
  // The person a task belongs to (or an HR admin) records who they are waiting on, and resolves it once unblocked.
  async function dependencyActor(req, taskId) {
    const task = await getTask(db, taskId);
    if (!task) fail(404, 'Task not found.');
    const who = await access(req);
    if (!manages(who, task) && !doing(who, task)) fail(req.user.role === 'viewer' ? 403 : 404, req.user.role === 'viewer' ? 'You do not have access to update tasks.' : 'Task not found.');
    return task;
  }
  app.post('/api/tasks/:id/dependencies', async (req, res) => {
    const { ownerId, reason } = dependencySchema.parse(req.body);
    const id = randomUUID();
    await transaction(db, async () => {
      await db.prepare('SELECT id FROM tasks WHERE id=? FOR UPDATE').get(req.params.id);
      const task = await dependencyActor(req, req.params.id);
      if (task.archivedAt) fail(409, 'This task is archived. Restore it before making changes.');
      if (task.status === 'Done') fail(409, 'This task is done. Reopen it to add what it is waiting on.');
      if (!task.ownerId) fail(409, 'Assign this task to someone before adding what it is waiting on.');
      if (ownerId === task.ownerId) fail(400, 'Choose someone other than the person doing the task.');
      if (!await db.prepare('SELECT id FROM owners WHERE id=?').get(ownerId)) fail(400, 'Choose an existing person.');
      if (await db.prepare('SELECT id FROM task_dependencies WHERE task_id=? AND waiting_on=? AND resolved_at IS NULL').get(task.id, ownerId)) fail(409, 'This task is already waiting on that person.');
      await db.prepare('INSERT INTO task_dependencies (id,task_id,waiting_on,reason,created_by,created_at) VALUES (?,?,?,?,?,?)').run(id, task.id, ownerId, reason, req.user.id, now());
      const item = await getDependency(db, id);
      await audit(db, req.user, 'added dependency', 'task', task.id, task.title, null, { waitingOn: item.waitingOn, reason });
      // Waiting on someone makes the task "Dependent on others", remembering where it was.
      if (task.status !== WAITING) {
        await db.prepare('UPDATE tasks SET status=?,status_before_wait=?,updated_at=?,updated_by=?,version=version+1 WHERE id=?').run(WAITING, task.status, now(), req.user.id, task.id);
        await audit(db, req.user, 'updated', 'task', task.id, task.title, { status: task.status }, { status: WAITING });
      }
    });
    const dependency = await getDependency(db, id);
    res.status(201).json({ dependency, task: await getTask(db, dependency.taskId) });
  });
  app.post('/api/dependencies/:id/resolve', async (req, res) => {
    const { note } = resolveDependencySchema.parse(req.body);
    await transaction(db, async () => {
      const row = await db.prepare('SELECT * FROM task_dependencies WHERE id=? FOR UPDATE').get(req.params.id);
      if (!row) fail(404, 'Dependency not found.');
      const task = await dependencyActor(req, row.task_id);
      if (row.resolved_at) fail(409, 'This has already been resolved.');
      const before = await getDependency(db, row.id);
      await db.prepare('UPDATE task_dependencies SET resolved_at=?,resolved_by=?,resolution=? WHERE id=?').run(now(), req.user.id, note, row.id);
      await audit(db, req.user, 'resolved dependency', 'task', task.id, task.title, { waitingOn: before.waitingOn, reason: before.reason }, { waitingOn: before.waitingOn, resolution: note });
      // Once nobody is left to wait on, the task goes back to the status it had before.
      const open = await db.prepare('SELECT id FROM task_dependencies WHERE task_id=? AND resolved_at IS NULL').get(task.id);
      if (!open && task.status === WAITING) {
        const back = (await db.prepare('SELECT status_before_wait FROM tasks WHERE id=?').get(task.id)).status_before_wait || 'In progress';
        await db.prepare("UPDATE tasks SET status=?,status_before_wait='',updated_at=?,updated_by=?,version=version+1 WHERE id=?").run(back, now(), req.user.id, task.id);
        await audit(db, req.user, 'updated', 'task', task.id, task.title, { status: WAITING }, { status: back });
      }
    });
    const dependency = await getDependency(db, req.params.id);
    res.json({ dependency, task: await getTask(db, dependency.taskId) });
  });

  // Projects: anyone linked to a person can start a project (and leads it) or step up to lead an existing
  // one. Leads step down themselves; HR admins can remove any lead. Every change is in the activity log.
  const projectPayload = async (id) => (await allProjects(db)).find((item) => item.id === id);
  async function leader(req) {
    const who = await access(req);
    if (!who.ownerId) fail(409, 'Your account isn’t linked to a person yet. Ask your HR admin to link it under Access.');
    return who;
  }
  // Super Admins and Admins enter the company's projects; people then pick theirs on their profile.
  app.post('/api/projects', requireCatalogEditor, async (req, res) => {
    const { name } = projectSchema.parse(req.body);
    const id = randomUUID();
    await transaction(db, async () => {
      const who = await access(req);
      if (await db.prepare('SELECT id FROM projects WHERE lower(name)=lower(?)').get(name)) fail(409, 'A project with this name already exists.');
      const at = now();
      await db.prepare('INSERT INTO projects (id,name,created_by,created_at) VALUES (?,?,?,?)').run(id, name, req.user.id, at);
      await audit(db, req.user, 'created', 'project', id, name, null, await projectPayload(id));
    });
    res.status(201).json({ project: await projectPayload(id) });
  });
  app.post('/api/projects/:id/lead', async (req, res) => {
    await transaction(db, async () => {
      const who = await leader(req);
      const project = await db.prepare('SELECT * FROM projects WHERE id=? FOR UPDATE').get(req.params.id);
      if (!project) fail(404, 'Project not found.');
      const roleId = leadSchema.parse(req.body || {}).roleId || 'owner';
      if (!await db.prepare('SELECT 1 FROM lead_roles WHERE id=?').get(roleId)) fail(400, 'Choose a lead role.');
      if (await db.prepare('SELECT 1 FROM project_leads WHERE project_id=? AND owner_id=?').get(project.id, who.ownerId)) fail(409, 'You already lead this project.');
      const before = await projectPayload(project.id);
      await db.prepare('INSERT INTO project_leads (project_id,owner_id,role_id,created_by,created_at) VALUES (?,?,?,?,?)').run(project.id, who.ownerId, roleId, req.user.id, now());
      await audit(db, req.user, 'became owner', 'project', project.id, project.name, before, await projectPayload(project.id));
    });
    res.json({ project: await projectPayload(req.params.id) });
  });
  // Admins and Super Admins put anyone on a project as a lead, with a role (Owner, Program Manager, ...).
  app.post('/api/projects/:id/leads', requireStaff, async (req, res) => {
    const { ownerId, roleId } = z.object({ ownerId: z.uuid('Choose a person.'), roleId: z.string().max(64).optional() }).strict().parse(req.body);
    await transaction(db, async () => {
      const project = await db.prepare('SELECT * FROM projects WHERE id=? FOR UPDATE').get(req.params.id);
      if (!project) fail(404, 'Project not found.');
      const person = await db.prepare('SELECT id, name FROM owners WHERE id=?').get(ownerId);
      if (!person) fail(400, 'Choose an existing person.');
      const role = roleId || 'owner';
      const roleRow = await db.prepare('SELECT name FROM lead_roles WHERE id=?').get(role);
      if (!roleRow) fail(400, 'Choose a lead role.');
      if (await db.prepare('SELECT 1 FROM project_leads WHERE project_id=? AND owner_id=?').get(project.id, ownerId)) fail(409, `${person.name} already leads this project. Change their role instead.`);
      const before = await projectPayload(project.id);
      await db.prepare('INSERT INTO project_leads (project_id,owner_id,role_id,created_by,created_at) VALUES (?,?,?,?,?)').run(project.id, ownerId, role, req.user.id, now());
      if (!await db.prepare('SELECT 1 FROM project_members WHERE project_id=? AND owner_id=?').get(project.id, ownerId)) await db.prepare('INSERT INTO project_members (project_id,owner_id,created_at) VALUES (?,?,?)').run(project.id, ownerId, now());
      await audit(db, req.user, `assigned ${person.name} as ${roleRow.name}`, 'project', project.id, project.name, before, await projectPayload(project.id));
    });
    res.status(201).json({ project: await projectPayload(req.params.id) });
  });
  // A lead changes their own role; Admins and Super Admins change anyone's.
  app.patch('/api/projects/:id/leads/:ownerId', async (req, res) => {
    const { roleId } = z.object({ roleId: z.string().min(1, 'Choose a lead role.').max(64) }).strict().parse(req.body);
    await transaction(db, async () => {
      const who = await access(req);
      if (!who.staff && req.params.ownerId !== who.ownerId) fail(403, 'Only Admins and Super Admins can change another lead’s role.');
      const project = await db.prepare('SELECT * FROM projects WHERE id=? FOR UPDATE').get(req.params.id);
      if (!project) fail(404, 'Project not found.');
      const roleRow = await db.prepare('SELECT name FROM lead_roles WHERE id=?').get(roleId);
      if (!roleRow) fail(400, 'Choose a lead role.');
      const lead = await db.prepare('SELECT o.name FROM project_leads pl JOIN owners o ON o.id=pl.owner_id WHERE pl.project_id=? AND pl.owner_id=?').get(project.id, req.params.ownerId);
      if (!lead) fail(404, 'This person doesn’t lead this project.');
      const before = await projectPayload(project.id);
      await db.prepare('UPDATE project_leads SET role_id=? WHERE project_id=? AND owner_id=?').run(roleId, project.id, req.params.ownerId);
      await audit(db, req.user, `made ${lead.name} ${roleRow.name}`, 'project', project.id, project.name, before, await projectPayload(project.id));
    });
    res.json({ project: await projectPayload(req.params.id) });
  });
  app.delete('/api/projects/:id/leads/:ownerId', async (req, res) => {
    await transaction(db, async () => {
      const who = await access(req);
      if (!who.staff && req.params.ownerId !== who.ownerId) fail(403, 'Only Admins and Super Admins can remove another owner.');
      const project = await db.prepare('SELECT * FROM projects WHERE id=? FOR UPDATE').get(req.params.id);
      if (!project) fail(404, 'Project not found.');
      if (!await db.prepare('SELECT 1 FROM project_leads WHERE project_id=? AND owner_id=?').get(project.id, req.params.ownerId)) fail(404, 'This person isn’t an owner of this project.');
      const before = await projectPayload(project.id);
      await db.prepare('DELETE FROM project_leads WHERE project_id=? AND owner_id=?').run(project.id, req.params.ownerId);
      await audit(db, req.user, req.params.ownerId === who.ownerId ? 'stepped down as owner' : 'removed owner', 'project', project.id, project.name, before, await projectPayload(project.id));
    });
    res.json({ project: await projectPayload(req.params.id) });
  });

  // Transfer Ownership: an owner hands their project to someone else (a Super Admin can do it for any owner).
  app.post('/api/projects/:id/transfer', async (req, res) => {
    const { fromOwnerId, toOwnerId } = z.object({ fromOwnerId: z.uuid(), toOwnerId: z.uuid('Choose who takes over.') }).strict().parse(req.body);
    if (fromOwnerId === toOwnerId) fail(400, 'Choose someone else to take over.');
    await transaction(db, async () => {
      const who = await access(req);
      if (!who.staff && fromOwnerId !== who.ownerId) fail(403, 'Only the owner, an Admin or a Super Admin can transfer ownership.');
      const project = await db.prepare('SELECT * FROM projects WHERE id=? FOR UPDATE').get(req.params.id);
      if (!project) fail(404, 'Project not found.');
      if (!await db.prepare('SELECT 1 FROM project_leads WHERE project_id=? AND owner_id=?').get(project.id, fromOwnerId)) fail(404, 'This person isn’t an owner of this project.');
      const next = await db.prepare('SELECT o.id, o.name FROM owners o WHERE o.id=?').get(toOwnerId);
      if (!next) fail(400, 'Choose an existing person.');
      const before = await projectPayload(project.id);
      // The person taking over gets the same lead role.
      const { role_id: roleId } = await db.prepare('SELECT role_id FROM project_leads WHERE project_id=? AND owner_id=?').get(project.id, fromOwnerId);
      await db.prepare('DELETE FROM project_leads WHERE project_id=? AND owner_id=?').run(project.id, fromOwnerId);
      if (!await db.prepare('SELECT 1 FROM project_leads WHERE project_id=? AND owner_id=?').get(project.id, toOwnerId)) await db.prepare('INSERT INTO project_leads (project_id,owner_id,role_id,created_by,created_at) VALUES (?,?,?,?,?)').run(project.id, toOwnerId, roleId || 'owner', req.user.id, now());
      await audit(db, req.user, `transferred ownership to ${next.name}`, 'project', project.id, project.name, before, await projectPayload(project.id));
    });
    res.json({ project: await projectPayload(req.params.id) });
  });

  // Archiving hides a task from the active list, progress and reports without deleting it.
  for (const [action, archive] of [['archive', true], ['restore', false]]) app.post(`/api/tasks/:id/${action}`, async (req, res) => {
    const { version } = z.object({ version: versionSchema }).strict().parse(req.body);
    await transaction(db, async () => {
      await db.prepare('SELECT id FROM tasks WHERE id=? FOR UPDATE').get(req.params.id);
      const before = await getTask(db, req.params.id);
      if (!before) fail(404, 'Task not found.');
      const who = await access(req);
      // Whoever asked can withdraw an ask that hasn't been accepted (it's archived, never deleted).
      const withdrawing = archive && before.assignedById === who.userId && before.acceptance !== 'accepted';
      if (!manages(who, before) && !withdrawing) fail(403, 'Only HR admins and this project’s leads can archive or restore its tasks.');
      if (before.version !== version) fail(409, 'Someone updated this task. Review the latest version and try again.');
      if (Boolean(before.archivedAt) === archive) fail(409, archive ? 'This task is already archived.' : 'This task is not archived.');
      if (!archive && before.parentId && (await getTask(db, before.parentId))?.archivedAt) fail(409, 'Its main task is archived. Restore the main task first.');
      const at = now();
      await db.prepare('UPDATE tasks SET archived_at=?,archived_by=?,updated_at=?,updated_by=?,version=version+1 WHERE id=?').run(archive ? at : null, archive ? req.user.id : null, at, req.user.id, before.id);
      // A main task's subtasks are archived with it, and come back with it.
      if (archive) await db.prepare('UPDATE tasks SET archived_at=?,archived_by=?,updated_at=?,updated_by=?,version=version+1 WHERE parent_id=? AND archived_at IS NULL').run(at, req.user.id, at, req.user.id, before.id);
      else await db.prepare('UPDATE tasks SET archived_at=NULL,archived_by=NULL,updated_at=?,updated_by=?,version=version+1 WHERE parent_id=? AND archived_at=?').run(at, req.user.id, before.id, before.archivedAt);
      await audit(db, req.user, archive ? 'archived' : 'restored', 'task', before.id, before.title, before, await getTask(db, before.id));
      await syncParent(req, before.parentId);
    });
    res.json({ task: await getTask(db, req.params.id) });
  });

  // Parking a task for later: the people doing it, its project's leads and the Super Admin can park and unpark it.
  for (const [action, park] of [['park', true], ['unpark', false]]) app.post(`/api/tasks/:id/${action}`, async (req, res) => {
    const { version } = z.object({ version: versionSchema }).strict().parse(req.body);
    await transaction(db, async () => {
      await db.prepare('SELECT id FROM tasks WHERE id=? FOR UPDATE').get(req.params.id);
      const before = await getTask(db, req.params.id);
      if (!before || before.archivedAt) fail(404, 'Task not found.');
      const who = await access(req);
      if (!manages(who, before) && !doing(who, before)) fail(403, 'Only the people doing this task, its project’s leads or the Super Admin can park it.');
      if (before.version !== version) fail(409, 'Someone updated this task. Review the latest version and try again.');
      if (Boolean(before.parkedAt) === park) fail(409, park ? 'This task is already parked.' : 'This task is not parked.');
      if (park && before.status === 'Done') fail(409, 'This task is already done.');
      const at = now();
      await db.prepare('UPDATE tasks SET parked_at=?,parked_by=?,updated_at=?,updated_by=?,version=version+1 WHERE id=?').run(park ? at : null, park ? req.user.id : null, at, req.user.id, before.id);
      // A parked task isn't on today's plan.
      if (park) await db.prepare('DELETE FROM daily_picks WHERE task_id=? AND day=?').run(before.id, todayIn(config.timezone));
      await audit(db, req.user, park ? 'parked for later' : 'unparked', 'task', before.id, before.title, before, await getTask(db, before.id));
    });
    res.json({ task: await getTask(db, req.params.id) });
  });

  for (const [kind, table, field] of [['departments', 'departments', 'department_id'], ['owners', 'owners', 'owner_id']]) {
    app.post(`/api/${kind}`, kind === 'departments' ? requireCatalogEditor : requireAdmin, async (req, res) => {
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
        if (kind === 'owners' && await db.prepare('SELECT 1 FROM project_leads WHERE owner_id=?').get(item.id)) fail(409, 'This person leads a project. Remove them as lead under Projects first.');
        if (kind === 'owners' && await db.prepare('SELECT id FROM task_dependencies WHERE waiting_on=?').get(item.id)) fail(409, 'This person is named in task dependencies, which are kept for the record.');
        if (kind === 'owners' && await db.prepare('SELECT id FROM users WHERE owner_id=?').get(item.id)) fail(409, 'This person is linked to a login. Change that account under Access first.');
        if (kind === 'departments' && (await db.prepare('SELECT count(*) AS count FROM departments').get()).count <= 1) fail(409, 'Keep at least one department.');
        await db.prepare(`DELETE FROM ${table} WHERE id=?`).run(item.id);
        await audit(db, req.user, 'deleted', kind, item.id, item.name, item);
      });
      res.status(204).end();
    });
  }

  // Lead roles (Owner, Manager, Technical Lead, ...): Super Admins add more, so no new code is needed for a new title.
  // The order people present in on the office display, set from the display itself (or by the Super Admin).
  // People left out go after, by name. Every other view lists people alphabetically.
  app.put('/api/owners/display-order', async (req, res) => {
    if (!['admin', 'display'].includes(req.user.role)) fail(403, 'Only the office display can change the presenting order.');
    const { ids } = displayOrderSchema.parse(req.body);
    const known = new Set((await db.prepare('SELECT id FROM owners').all()).map((row) => row.id));
    if (ids.some((id) => !known.has(id)) || new Set(ids).size !== ids.length) fail(400, 'Choose existing people, each once.');
    await transaction(db, async () => {
      await db.prepare('UPDATE owners SET display_order=NULL').run();
      for (const [index, id] of ids.entries()) await db.prepare('UPDATE owners SET display_order=? WHERE id=?').run(index, id);
      await audit(db, req.user, 'set the display order', 'people', 'display-order', 'Office display order', null, { ids });
    });
    res.json({ owners: (await catalog()).owners });
  });
  app.post('/api/lead-roles', requireStaff, async (req, res) => {
    const { name } = catalogSchema.parse(req.body);
    if (await db.prepare('SELECT id FROM lead_roles WHERE lower(name)=lower(?)').get(name)) fail(409, 'This role already exists.');
    const item = { id: randomUUID(), name };
    await transaction(db, async () => {
      await db.prepare('INSERT INTO lead_roles (id,name) VALUES (?,?)').run(item.id, name);
      await audit(db, req.user, 'created', 'lead role', item.id, name, null, item);
    });
    res.status(201).json({ item, leadRoles: await leadRoles(db) });
  });
  app.delete('/api/lead-roles/:id', requireAdmin, async (req, res) => {
    await transaction(db, async () => {
      const item = await db.prepare('SELECT * FROM lead_roles WHERE id=?').get(req.params.id);
      if (!item) fail(404, 'Role not found.');
      if (await db.prepare('SELECT 1 FROM project_leads WHERE role_id=?').get(item.id)) fail(409, 'Someone leads a project with this role. Change their role first.');
      if ((await db.prepare('SELECT count(*) AS count FROM lead_roles').get()).count <= 1) fail(409, 'Keep at least one lead role.');
      await db.prepare('DELETE FROM lead_roles WHERE id=?').run(item.id);
      await audit(db, req.user, 'deleted', 'lead role', item.id, item.name, item);
    });
    res.json({ leadRoles: await leadRoles(db) });
  });

  // Any account can be linked to a person, so it has "my tasks" and can lead projects. HR picks the person
  // explicitly ("" means not linked); names aren't matched, since two people can share one.
  async function linkedOwner(ownerId) {
    if (!ownerId) return null;
    if (!await db.prepare('SELECT id FROM owners WHERE id=?').get(ownerId)) fail(400, 'Choose an existing person to link.');
    return ownerId;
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

  // Task aging for a set of tasks: average and oldest days open, counted from the day the task was created.
  function aging(tasks, today) {
    const ages = tasks.filter((t) => t.status !== 'Done' && !t.parked_at).map((t) => Math.max(0, Math.round((Date.parse(today) - Date.parse(t.created_at.slice(0, 10))) / 86400000)));
    return { averageAge: ages.length ? Math.round(ages.reduce((a, b) => a + b, 0) / ages.length) : 0, oldestAge: ages.length ? Math.max(...ages) : 0 };
  }
  // The directory: everyone's contact details, manager, projects and how their tasks are going. Everyone can
  // see it (to find and contact people); only Super Admins change accounts.
  app.get('/api/people', async (req, res) => {
    const users = await db.prepare('SELECT * FROM users ORDER BY lower(name)').all();
    const byEmail = new Map(users.map((u) => [u.email.toLowerCase(), u]));
    const members = await db.prepare('SELECT pm.owner_id, p.name FROM project_members pm JOIN projects p ON p.id=pm.project_id ORDER BY lower(p.name)').all();
    const leads = await db.prepare("SELECT pl.owner_id, p.name, coalesce(r.name, 'Owner') AS role FROM project_leads pl JOIN projects p ON p.id=pl.project_id LEFT JOIN lead_roles r ON r.id=pl.role_id ORDER BY lower(p.name)").all();
    // Each task counts for the person it's given to and anyone sharing it.
    // BAU never finishes, so it's left out, as on the dashboard.
    const tasks = await db.prepare(`SELECT t.owner_id, t.status, t.due, t.assigned, t.created_at, t.parked_at FROM tasks t WHERE t.archived_at IS NULL AND coalesce(t.repeat,'')='' AND t.owner_id IS NOT NULL
      UNION ALL SELECT tp.owner_id, t.status, t.due, t.assigned, t.created_at, t.parked_at FROM task_partners tp JOIN tasks t ON t.id=tp.task_id WHERE t.archived_at IS NULL AND coalesce(t.repeat,'')=''`).all();
    const today = todayIn(config.timezone);
    // The office display is a screen, not a person, so it isn't listed.
    res.json({ people: users.filter((u) => u.role !== 'display').map((u) => {
      const mine = tasks.filter((t) => u.owner_id && t.owner_id === u.owner_id);
      const manager = u.manager_email ? byEmail.get(u.manager_email.toLowerCase()) : null;
      return {
        ...publicUser(u),
        manager: u.manager_email ? { email: u.manager_email, name: manager?.name || '', joined: Boolean(manager) } : null,
        reports: users.filter((other) => other.manager_email && other.manager_email.toLowerCase() === u.email.toLowerCase()).length,
        working: members.filter((m) => u.owner_id && m.owner_id === u.owner_id).map((m) => m.name),
        leading: leads.filter((l) => u.owner_id && l.owner_id === u.owner_id).map((l) => l.name),
        leadRoles: leads.filter((l) => u.owner_id && l.owner_id === u.owner_id).map((l) => ({ project: l.name, role: l.role })),
        tasks: { total: mine.filter((t) => !t.parked_at || t.status === 'Done').length, done: mine.filter((t) => t.status === 'Done').length, overdue: mine.filter((t) => t.status !== 'Done' && !t.parked_at && t.due && t.due < today).length, parked: mine.filter((t) => t.parked_at && t.status !== 'Done').length, ...aging(mine, today) },
      };
    }) });
  });
  app.get('/api/users', requireStaff, async (req, res) => res.json({ users: (await db.prepare('SELECT * FROM users ORDER BY created_at,id').all()).map(publicUser) }));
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
      const ownerId = ['assignee', 'coordinator'].includes(fields.role) ? await assigneeOwner(actor, fields.ownerId, fields.name) : await linkedOwner(fields.ownerId);
      await db.prepare(`INSERT INTO users (id,name,email,password_hash,role,company,owner_id,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)`).run(id, fields.name, fields.email, hash, fields.role, companyForEmail(fields.email, config.companyDomains), ownerId, at, at);
      await audit(db, actor, 'created', 'user', id, fields.name, null, publicUser(await db.prepare('SELECT * FROM users WHERE id=?').get(id)));
    });
    res.status(201).json({ user: publicUser(await db.prepare('SELECT * FROM users WHERE id=?').get(id)) });
  });
  app.patch('/api/users/:id', requireStaff, async (req, res) => {
    // Admins change only someone's access, and never to or from Super Admin.
    const byAdmin = req.user.role === 'coordinator';
    if (byAdmin && Object.keys(req.body || {}).some((key) => key !== 'role')) fail(403, 'Only Super Admins can disable accounts or change linked people. Admins change access only.');
    const patch = byAdmin ? adminRoleSchema.parse(req.body) : patchUserSchema.parse(req.body);
    await transaction(db, async () => {
      if (!db.local) await db.prepare('SELECT pg_advisory_xact_lock(734804)').get();
      const user = await db.prepare('SELECT * FROM users WHERE id=?').get(req.params.id);
      if (!user) fail(404, 'User not found.');
      if (byAdmin && user.id === req.user.id) fail(400, 'Ask a Super Admin to change your own access.');
      if (byAdmin && (user.role === 'admin' || patch.role === 'admin')) fail(403, 'Only Super Admins can give or take away Super Admin access.');
      const role = patch.role ?? user.role;
      const active = patch.active === undefined ? user.active : Number(patch.active);
      if (user.id === req.user.id && (!active || role !== 'admin')) fail(400, 'You cannot remove your own Super Admin access.');
      if (user.role === 'admin' && user.active && (!active || role !== 'admin') && (await db.prepare("SELECT count(*) AS count FROM users WHERE role='admin' AND active=1").get()).count <= 1) fail(409, 'Keep at least one active Super Admin.');
      // The office display is a screen, not a person: it is unlinked from any person and their details.
      const ownerId = role === 'display' ? null : ['assignee', 'coordinator'].includes(role) ? await assigneeOwner(req.user, patch.ownerId || user.owner_id, patch.name ?? user.name)
        : patch.ownerId === undefined ? user.owner_id : await linkedOwner(patch.ownerId);
      await db.prepare('UPDATE users SET name=?,role=?,owner_id=?,active=?,updated_at=? WHERE id=?').run(patch.name ?? user.name, role, ownerId, active, now(), user.id);
      if (role === 'display') {
        await db.prepare("UPDATE users SET manager_email='',profile_done=1 WHERE id=?").run(user.id);
        // The person it was linked to goes too, unless tasks, waiting-on notes or another login still name them.
        const old = user.owner_id;
        const used = old && (await db.prepare('SELECT 1 FROM tasks WHERE owner_id=? UNION ALL SELECT 1 FROM task_partners WHERE owner_id=? UNION ALL SELECT 1 FROM task_dependencies WHERE waiting_on=? UNION ALL SELECT 1 FROM users WHERE owner_id=? LIMIT 1').get(old, old, old, old));
        if (old && !used) {
          for (const table of ['project_members', 'project_leads', 'daily_picks']) await db.prepare(`DELETE FROM ${table} WHERE owner_id=?`).run(old);
          await db.prepare('DELETE FROM owners WHERE id=?').run(old);
        }
      }
      if (role !== user.role || active !== user.active || ownerId !== user.owner_id) await db.prepare('DELETE FROM sessions WHERE user_id=?').run(user.id);
      await audit(db, req.user, 'updated', 'user', user.id, patch.name ?? user.name, publicUser(user), publicUser(await db.prepare('SELECT * FROM users WHERE id=?').get(user.id)));
    });
    res.json({ user: publicUser(await db.prepare('SELECT * FROM users WHERE id=?').get(req.params.id)) });
  });
  // Deleting a login removes it for good: the account, its sign-ins and the person it stands for. Their tasks,
  // shared tasks, waiting-on notes and projects move to the person chosen. The activity log keeps their name.
  app.delete('/api/users/:id', requireAdmin, async (req, res) => {
    const { confirmEmail, moveTo } = deleteUserSchema.parse(req.body || {});
    const result = await transaction(db, async () => {
      if (!db.local) await db.prepare('SELECT pg_advisory_xact_lock(734804)').get();
      const user = await db.prepare('SELECT * FROM users WHERE id=? FOR UPDATE').get(req.params.id);
      if (!user) fail(404, 'User not found.');
      if (user.id === req.user.id) fail(400, 'You can’t delete your own login.');
      if (user.email.toLowerCase() !== confirmEmail) fail(400, 'Type the login’s email exactly to confirm.');
      if (user.role === 'admin' && user.active && (await db.prepare("SELECT count(*) AS count FROM users WHERE role='admin' AND active=1").get()).count <= 1) fail(409, 'Keep at least one active Super Admin.');
      const person = user.owner_id && !(await db.prepare('SELECT 1 FROM users WHERE owner_id=? AND id<>?').get(user.owner_id, user.id)) ? user.owner_id : null;
      let moved = 0;
      if (person) {
        const used = await db.prepare(`SELECT (SELECT count(*) FROM tasks WHERE owner_id=?) + (SELECT count(*) FROM task_partners WHERE owner_id=?) + (SELECT count(*) FROM task_dependencies WHERE waiting_on=?) + (SELECT count(*) FROM project_leads WHERE owner_id=?) AS count`).get(person, person, person, person);
        moved = Number(used.count);
        if (moved && !moveTo) fail(409, `${user.name} has tasks or projects. Choose who they move to.`);
        if (moveTo) {
          if (moveTo === person) fail(400, 'Choose someone else to take over.');
          if (!await db.prepare('SELECT id FROM owners WHERE id=?').get(moveTo)) fail(400, 'Choose an existing person.');
          await db.prepare('UPDATE tasks SET owner_id=?,version=version+1,updated_at=?,updated_by=? WHERE owner_id=?').run(moveTo, now(), req.user.id, person);
          await db.prepare('UPDATE task_dependencies SET waiting_on=? WHERE waiting_on=?').run(moveTo, person);
          for (const [table, key] of [['task_partners', 'task_id'], ['project_members', 'project_id'], ['project_leads', 'project_id']]) {
            await db.prepare(`UPDATE ${table} SET owner_id=? WHERE owner_id=? AND ${key} NOT IN (SELECT ${key} FROM ${table} WHERE owner_id=?)`).run(moveTo, person, moveTo);
          }
          // A task can't be shared with the person it's given to.
          await db.prepare('DELETE FROM task_partners tp USING tasks t WHERE t.id=tp.task_id AND tp.owner_id=t.owner_id').run();
        }
        for (const table of ['task_partners', 'project_members', 'project_leads', 'daily_picks']) await db.prepare(`DELETE FROM ${table} WHERE owner_id=?`).run(person);
      }
      // Every other mention of the login (who created or changed things) is cleared; names in the log stay.
      const refs = await db.prepare(`SELECT cl.relname AS tbl, att.attname AS col FROM pg_constraint c JOIN pg_class cl ON cl.oid=c.conrelid
        JOIN pg_attribute att ON att.attrelid=c.conrelid AND att.attnum = ANY(c.conkey) WHERE c.contype='f' AND c.confrelid='users'::regclass AND c.confdeltype<>'c'`).all();
      for (const { tbl, col } of refs) await db.prepare(`UPDATE "${tbl}" SET "${col}"=NULL WHERE "${col}"=?`).run(user.id);
      await db.prepare("UPDATE users SET manager_email='' WHERE lower(manager_email)=lower(?)").run(user.email);
      await db.prepare('DELETE FROM users WHERE id=?').run(user.id);
      if (person) await db.prepare('DELETE FROM owners WHERE id=?').run(person);
      await audit(db, req.user, 'deleted login', 'user', user.id, `${user.name} (${user.email})`, publicUser(user));
      return { moved };
    });
    res.json(result);
  });
  // Only the Super Admin changes someone's manager (people can't, once it's set at sign-up).
  app.put('/api/users/:id/manager', requireAdmin, async (req, res) => {
    const { managerEmail } = z.object({ managerEmail: z.union([z.email('Enter the manager’s work email.').trim().toLowerCase().max(254), z.literal('')]) }).strict().parse(req.body);
    const user = await db.prepare('SELECT * FROM users WHERE id=?').get(req.params.id);
    if (!user) fail(404, 'Account not found.');
    if (user.role === 'display') fail(400, 'The office display has no manager.');
    if (managerEmail && managerEmail === user.email.toLowerCase()) fail(400, 'Someone can’t be their own manager.');
    // Nobody can end up above themselves, directly or through the people in between.
    const seen = new Set();
    for (let email = managerEmail; email && !seen.has(email);) {
      seen.add(email);
      const above = await db.prepare('SELECT name,manager_email FROM users WHERE lower(email)=?').get(email);
      email = (above?.manager_email || '').toLowerCase();
      if (email === user.email.toLowerCase()) fail(400, `${above.name} already reports to ${user.name}. Change ${above.name}’s manager first.`);
    }
    await transaction(db, async () => {
      await db.prepare('UPDATE users SET manager_email=?,updated_at=? WHERE id=?').run(managerEmail, now(), user.id);
      await audit(db, req.user, 'changed manager', 'user', user.id, user.name, { managerEmail: user.manager_email || '' }, { managerEmail });
    });
    res.json({ user: publicUser(await db.prepare('SELECT * FROM users WHERE id=?').get(user.id)) });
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
  // Super Admins see the whole log. Everyone else sees what touched their own work: tasks given to them, shared
  // with them, asked by them or their team's, their projects, their own account, and what they did themselves.
  // The office display shows every task and project change, like its board, but no account changes.
  app.get('/api/audit', async (req, res) => {
    const before = req.query.before ? z.coerce.number().int().positive().max(2147483647).parse(req.query.before) : 2147483647;
    let rows;
    if (['admin', 'coordinator'].includes(req.user.role)) rows = await db.prepare('SELECT * FROM audit_log WHERE id<? ORDER BY id DESC LIMIT 51').all(before);
    else if (req.user.role === 'display') rows = await db.prepare("SELECT * FROM audit_log WHERE id<? AND entity_type IN ('task','project') ORDER BY id DESC LIMIT 51").all(before);
    else {
      const me = req.user.owner_id || null;
      const team = new Set((await db.prepare("SELECT owner_id FROM users WHERE active=1 AND owner_id IS NOT NULL AND manager_email<>'' AND lower(manager_email)=lower(?)").all(req.user.email)).map((row) => row.owner_id));
      const projectIds = me ? [...new Set((await db.prepare('SELECT project_id FROM project_leads WHERE owner_id=? UNION SELECT project_id FROM project_members WHERE owner_id=?').all(me, me)).map((row) => row.project_id))] : [];
      const led = new Set(me ? (await db.prepare('SELECT project_id FROM project_leads WHERE owner_id=?').all(me)).map((row) => row.project_id) : []);
      const onIt = (task, id) => task.ownerId === id || task.partners.some((p) => p.ownerId === id);
      const taskIds = (await allTasks(db)).filter((task) => (me && onIt(task, me)) || task.assignedById === req.user.id || [...team].some((id) => onIt(task, id)) || (task.projectId && led.has(task.projectId))).map((task) => task.id);
      rows = await db.prepare(`SELECT * FROM audit_log WHERE id<? AND (actor_id=? OR (entity_type='user' AND entity_id=?) OR (entity_type='task' AND entity_id = ANY(?::text[])) OR (entity_type='project' AND entity_id = ANY(?::text[]))) ORDER BY id DESC LIMIT 51`).all(before, req.user.id, req.user.id, taskIds, projectIds);
    }
    res.json({ entries: rows.slice(0, 50).map((row) => ({ id: row.id, actor: row.actor_name, action: row.action, entityType: row.entity_type, entityName: row.entity_name, before: row.before_json ? JSON.parse(row.before_json) : null, after: row.after_json ? JSON.parse(row.after_json) : null, createdAt: row.created_at })), hasMore: rows.length > 50 });
  });

  for (const format of ['csv', 'pdf']) app.get(`/api/reports/${format}`, requireStaff, async (req, res) => {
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

function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}
