import { randomBytes } from 'node:crypto';
import { readConfig } from '../server/config.js';
import { openDatabase, transaction, audit, now } from '../server/database.js';
import { hashPassword } from '../server/security.js';

const email = process.argv[2];
if (!email) throw new Error('Usage: npm run user:reset -- you@example.com');
const db = await openDatabase(readConfig());
try {
  const user = await db.prepare('SELECT * FROM users WHERE lower(email)=lower(?)').get(email);
  if (!user) throw new Error('Account not found.');
  const password = randomBytes(18).toString('base64url');
  const hash = await hashPassword(password);
  await transaction(db, async () => {
    await db.prepare('UPDATE users SET password_hash=?,must_change_password=1,updated_at=? WHERE id=?').run(hash, now(), user.id);
    await db.prepare('DELETE FROM sessions WHERE user_id=?').run(user.id);
    await audit(db, null, 'reset password', 'user', user.id, user.name);
  });
  console.log(`Temporary password for ${user.email}: ${password}`);
  console.log('The user must change it on the next sign-in.');
} finally { await db.close(); }
