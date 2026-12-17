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
    // Work-email domains of each company, e.g. "fabriq:fabriq.in;mtv:meiltechventures.com".
    // Sign-in checks the email against the company the person picks. Empty: no check.
    companyDomains: parseCompanyDomains(env.COMPANY_DOMAINS || ''),
    // The Super Admin is a company-wide view (screen-shared), so it doesn't give out tasks. Only the original
    // test suites, written when HR admins created every task, switch this on.
    // Super Admins are people with full control, so they give and take tasks too (SUPER_ADMIN_TASKS=false turns it off).
    superAdminTasks: env.SUPER_ADMIN_TASKS !== 'false',
    // Email for "Forgot password" links: any SMTP mailbox (Google Workspace, Microsoft 365, Zoho, ...).
    // Microsoft 365 / Outlook sends through Microsoft Graph with an app registration (MS_TENANT_ID, MS_CLIENT_ID,
    // MS_CLIENT_SECRET) and MAIL_FROM as the mailbox; it's used when set, otherwise SMTP.
    mail: env.MS_TENANT_ID && env.MS_CLIENT_ID && env.MS_CLIENT_SECRET && env.MAIL_FROM
      ? { provider: 'graph', tenantId: env.MS_TENANT_ID, clientId: env.MS_CLIENT_ID, clientSecret: env.MS_CLIENT_SECRET, from: env.MAIL_FROM }
      : env.SMTP_HOST ? { provider: 'smtp', host: env.SMTP_HOST, port: Number(env.SMTP_PORT || 587), user: env.SMTP_USER || '', pass: env.SMTP_PASS || '', from: env.MAIL_FROM || env.SMTP_USER || '' } : null,
  };
}

export function parseCompanyDomains(text) {
  const domains = {};
  for (const part of text.split(';')) {
    const [company, list = ''] = part.split(':');
    if (!company.trim()) continue;
    domains[company.trim().toLowerCase()] = list.split(',').map((d) => d.trim().toLowerCase().replace(/^@/, '')).filter(Boolean);
  }
  return domains;
}

/** Whether the email may sign in as that company: its domain is listed for the company, or no domains are set. */
export function emailMatchesCompany(email, company, domains = {}) {
  const list = domains?.[company];
  if (!list?.length) return true;
  const domain = email.split('@').pop().toLowerCase();
  return list.some((d) => domain === d || domain.endsWith(`.${d}`));
}

/** The company whose listed domain the email uses; fabrIQ when none matches. */
export function companyForEmail(email, domains = {}) {
  return Object.keys(domains || {}).find((company) => domains[company].length && emailMatchesCompany(email, company, domains)) || 'fabriq';
}

export function todayIn(timezone) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}
