import pg from 'pg';
import { randomUUID } from 'node:crypto';
import { openDatabase } from '../server/database.js';

// TEST_DATABASE_URL is deliberately separate from the app's DATABASE_URL.
// Real-server tests are restricted to a disposable database on this machine.
export async function openTestDatabase(config = {}) {
  if (!process.env.TEST_DATABASE_URL) return openDatabase(config);
  const url = new URL(process.env.TEST_DATABASE_URL);
  if (!['localhost', '127.0.0.1'].includes(url.hostname) || url.pathname !== '/fabriq_qa') {
    throw new Error('Database tests require the disposable local fabriq_qa database.');
  }
  const admin = new pg.Client({ connectionString: url.href });
  await admin.connect();
  const schema = `qa_${randomUUID().replaceAll('-', '')}`;
  await admin.query(`CREATE SCHEMA ${schema}`);
  url.searchParams.set('options', `-c search_path=${schema}`);
  let db;
  try { db = await openDatabase({ ...config, databaseUrl: url.href }); }
  catch (error) { await admin.query(`DROP SCHEMA ${schema} CASCADE`); await admin.end(); throw error; }
  const close = db.close;
  db.testDatabaseUrl = url.href;
  db.close = async () => {
    try { await close(); }
    finally { try { await admin.query(`DROP SCHEMA ${schema} CASCADE`); } finally { await admin.end(); } }
  };
  return db;
}
