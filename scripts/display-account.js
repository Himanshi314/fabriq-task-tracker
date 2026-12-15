import { randomBytes, randomUUID } from 'node:crypto';
import { readConfig } from '../server/config.js';
import { openDatabase, transaction, audit, now } from '../server/database.js';
import { hashPassword } from '../server/security.js';

// Creates the read-only "Office Display" login for the office screen (or gives it a new temporary password).
const email = (process.argv[2] || '').trim().toLowerCase();
if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error('Usage: npm run user:display -- tv@yourcompany.com');
const db = await openDatabase(readConfig());
try {
  const password = `${randomBytes(18).toString('base64url')}#7a`; // always has a letter, number and symbol
  const hash = await hashPassword(password);
  const existing = await db.prepare('SELECT * FROM users WHERE lower(email)=lower(?)').get(email);
  if (existing && existing.role !== 'display') throw new Error(`${email} is already someone's account. Use another email for the office screen.`);
  await transaction(db, async () => {
    if (existing) {
      await db.prepare('UPDATE users SET password_hash=?,must_change_password=1,active=1,updated_at=? WHERE id=?').run(hash, now(), existing.id);
      await db.prepare('DELETE FROM sessions WHERE user_id=?').run(existing.id);
      await audit(db, null, 'reset password', 'user', existing.id, existing.name);
    } else {
      const id = randomUUID();
      const at = now();
      await db.prepare(`INSERT INTO users (id,name,email,password_hash,role,company,must_change_password,profile_done,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)`)
        .run(id, 'Office Display', email, hash, 'display', 'fabriq', 1, 1, at, at);
      await audit(db, null, 'created user', 'user', id, 'Office Display');
    }
  });
  console.log(`Office Display login: ${email}`);
  console.log(`Temporary password: ${password}`);
  console.log('Sign in with "Super Admin Sign In" (no workspace). It asks for a new password once, then stays signed in for 90 days.');
} finally { await db.close(); }
