import { passwordProblem } from '../shared/password.js';
import { randomBytes, randomUUID, scrypt, timingSafeEqual, createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { now, publicUser, audit, transaction } from './database.js';

const derive = promisify(scrypt);
const options = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
export const COOKIE = 'fabriq_session';
export const sessionHash = (token) => createHash('sha256').update(token).digest('hex');
export const passwordValid = (password) => !passwordProblem(password);

export async function hashPassword(password) {
  const salt = randomBytes(16).toString('hex');
  const key = await derive(password, salt, 64, options);
  return `scrypt:${salt}:${key.toString('hex')}`;
}

export async function verifyPassword(password, encoded) {
  const [, salt, hex] = encoded.split(':');
  const expected = Buffer.from(hex, 'hex');
  const actual = await derive(password, salt, 64, options);
  return expected.length === actual.length && timingSafeEqual(actual, expected);
}

export async function bootstrapAdmin(db, admin) {
  if (await db.prepare("SELECT id FROM users WHERE role='admin' AND active=1").get()) return;
  if (!admin?.email || !passwordValid(admin.password)) throw new Error('First run requires ADMIN_EMAIL and ADMIN_PASSWORD (8+ characters with a letter, a number and a special character). Run npm run setup locally or set them in Vercel.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(admin.email)) throw new Error('ADMIN_EMAIL must be a valid email.');
  const hash = await hashPassword(admin.password);
  await transaction(db, async () => {
    if (!db.local) await db.prepare('SELECT pg_advisory_xact_lock(734802)').get();
    if (await db.prepare("SELECT id FROM users WHERE role='admin' AND active=1").get()) return;
    const id = randomUUID();
    const at = now();
    await db.prepare(`INSERT INTO users (id,name,email,password_hash,role,created_at,updated_at) VALUES (?,?,?,?,'admin',?,?)`)
      .run(id, admin.name || 'HR Admin', admin.email.trim().toLowerCase(), hash, at, at);
    await audit(db, null, 'created', 'user', id, admin.email, null, { role: 'admin', name: admin.name || 'HR Admin' });
  });
}

export async function setSession(db, config, res, userId, { long = false } = {}) {
  const token = randomBytes(32).toString('hex');
  const csrfToken = randomBytes(32).toString('hex');
  // The office screen stays signed in for 90 days; everyone else for a week.
  const maxAge = (long ? 90 : 7) * 24 * 60 * 60 * 1000;
  await db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(now());
  await db.prepare('INSERT INTO sessions (token_hash,user_id,csrf_token,expires_at) VALUES (?,?,?,?)')
    .run(sessionHash(token), userId, csrfToken, new Date(Date.now() + maxAge).toISOString());
  res.cookie(COOKIE, token, { httpOnly: true, sameSite: 'lax', secure: config.production, path: '/', maxAge });
  return csrfToken;
}

export function clearSession(res, config) {
  res.clearCookie(COOKIE, { httpOnly: true, sameSite: 'lax', secure: config.production, path: '/' });
}

export function authenticate(db) {
  return async (req, res, next) => {
    const token = req.cookies[COOKIE];
    if (!token || !/^[a-f0-9]{64}$/.test(token)) return res.status(401).json({ error: 'Please sign in.' });
    const session = await db.prepare(`SELECT s.csrf_token,s.token_hash,u.* FROM sessions s JOIN users u ON u.id=s.user_id
      WHERE s.token_hash=? AND s.expires_at>? AND u.active=1`).get(sessionHash(token), now());
    if (!session) return res.status(401).json({ error: 'Your session has expired. Please sign in again.' });
    req.user = session;
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && req.get('X-CSRF-Token') !== session.csrf_token) {
      return res.status(403).json({ error: 'Session verification failed. Refresh and try again.' });
    }
    next();
  };
}

export function requirePasswordChanged(req, res, next) {
  if (req.user.must_change_password) return res.status(403).json({ error: 'Change your temporary password to continue.', code: 'PASSWORD_CHANGE_REQUIRED' });
  next();
}

export function requireAdmin(req, res, next) {
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Super Admin access is required.' });
  next();
}

// Super Admins and Admins run the workspace together; only Super Admins delete, restrict people and reset passwords.
export function requireStaff(req, res, next) {
  if (!['admin', 'coordinator'].includes(req.user.role)) return res.status(403).json({ error: 'Admin access is required.' });
  next();
}

// Super Admins and Admins add the company's projects and departments.
export function requireCatalogEditor(req, res, next) {
  if (!['admin', 'coordinator'].includes(req.user.role)) return res.status(403).json({ error: 'Only Admins and Super Admins can add projects and departments.' });
  next();
}

export function requireReader(req, res, next) {
  if (!['admin', 'viewer'].includes(req.user.role)) return res.status(403).json({ error: 'Viewer access is required.' });
  next();
}

export function requireTaskUpdater(req, res, next) {
  if (!['admin', 'assignee', 'coordinator'].includes(req.user.role)) return res.status(403).json({ error: 'You do not have access to update tasks.' });
  next();
}

export const sessionPayload = (user, csrfToken) => ({ user: publicUser(user), csrfToken });
