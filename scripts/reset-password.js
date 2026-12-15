import { randomBytes } from 'node:crypto';
import { readConfig } from '../server/config.js';
import { openDatabase, transaction, audit, now } from '../server/database.js';
import { hashPassword } from '../server/security.js';

const email = process.argv[2];
if (!email) throw new Error('Usage: npm run user:reset -- you@example.com   (or --admin for the Super Admin)');
const db = await openDatabase(readConfig());
try {
  // --admin resets the active Super Admin, for when its email is forgotten too.
  const user = email === '--admin'
    ? await db.prepare("SELECT * FROM users WHERE role='admin' AND active=1 ORDER BY created_at LIMIT 1").get()
    : await db.prepare('SELECT * FROM users WHERE lower(email)=lower(?)').get(email);
  if (!user) throw new Error('Account not found.');
  const password = `${randomBytes(18).toString('base64url')}#7a`; // always has a letter, number and symbol
  const hash = await hashPassword(password);
  await transaction(db, async () => {
    await db.prepare('UPDATE users SET password_hash=?,must_change_password=1,updated_at=? WHERE id=?').run(hash, now(), user.id);
    await db.prepare('DELETE FROM sessions WHERE user_id=?').run(user.id);
    await audit(db, null, 'reset password', 'user', user.id, user.name);
  });
  console.log(`Temporary password for ${user.email}: ${password}`);
  console.log('The user must change it on the next sign-in.');
} finally { await db.close(); }
