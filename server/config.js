import 'dotenv/config';
import path from 'node:path';

export function readConfig(env = process.env) {
  const production = env.NODE_ENV === 'production';
  const appOrigin = env.APP_ORIGIN || (!production ? 'http://localhost:5173' : '');
  if (!appOrigin) throw new Error('APP_ORIGIN is required in production (your public HTTPS URL).');
  const origin = new URL(appOrigin);
  if (production && origin.protocol !== 'https:') throw new Error('Production APP_ORIGIN must use HTTPS.');
  if (origin.pathname !== '/' || origin.search || origin.hash || origin.username || origin.password) throw new Error('APP_ORIGIN must be an origin without a path, credentials, query or fragment.');
  const timezone = env.APP_TIMEZONE || 'Asia/Kolkata';
  new Intl.DateTimeFormat('en-CA', { timeZone: timezone });
  return {
    production,
    host: env.HOST || (production ? '0.0.0.0' : '127.0.0.1'),
    port: Number(env.PORT || 3001),
    appOrigin: origin.origin,
    timezone,
    databaseUrl: env.DATABASE_URL || env.POSTGRES_URL || '',
    localDbPath: path.resolve(env.LOCAL_DB_PATH || './data/postgres'),
    trustProxy: Number(env.TRUST_PROXY || 0),
    // Reference data is available only in development, never in production.
    seedTasks: !production && env.SEED_TASKS !== 'false',
    admin: { name: env.ADMIN_NAME || 'HR Admin', email: env.ADMIN_EMAIL, password: env.ADMIN_PASSWORD },
  };
}

export function todayIn(timezone) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}
