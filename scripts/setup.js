import { existsSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';

if (existsSync('.env')) {
  console.log('.env already exists; keeping your settings. Local login details are in .local-credentials.txt if created by setup.');
  process.exit(0);
}
const email = process.argv.find((arg) => arg.startsWith('--email='))?.slice(8) || 'admin@fabriq.local';
if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Use --email=you@example.com with a valid email address.');
const password = randomBytes(18).toString('base64url');
writeFileSync('.env', [
  'NODE_ENV=development', 'HOST=127.0.0.1', 'PORT=3001', 'APP_ORIGIN=http://localhost:5173',
  'DATABASE_URL=', 'LOCAL_DB_PATH=./data/postgres', 'APP_TIMEZONE=Asia/Kolkata', 'TRUST_PROXY=0',
  'ADMIN_NAME=HR Admin', `ADMIN_EMAIL=${email}`, `ADMIN_PASSWORD=${password}`, 'SEED_TASKS=true', '',
].join('\n'), { mode: 0o600 });
writeFileSync('.local-credentials.txt', `Local development login\nEmail: ${email}\nTemporary password: ${password}\n\nYou must change this password on your first sign-in.\nThese credentials are for the local database only; configure a separate admin in Vercel.\n`, { mode: 0o600 });
console.log('Created .env and .local-credentials.txt (both excluded from Git).');
console.log('Run npm run dev, open http://localhost:5173, and sign in using .local-credentials.txt.');
