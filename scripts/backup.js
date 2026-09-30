import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { readConfig } from '../server/config.js';
import { openDatabase, transaction } from '../server/database.js';

const db = await openDatabase(readConfig());
try {
  const tables = ['departments', 'owners', 'users', 'tasks', 'audit_log'];
  const backup = await transaction(db, async () => {
    await db.exec('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
    const data = {};
    for (const table of tables) data[table] = await db.prepare(`SELECT * FROM ${table}`).all();
    return { formatVersion: 1, createdAt: new Date().toISOString(), data };
  });
  const directory = path.resolve('backups');
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const filename = path.join(directory, `fabriq-${new Date().toISOString().replaceAll(':', '-')}.json`);
  writeFileSync(filename, JSON.stringify(backup, null, 2), { mode: 0o600 });
  console.log(`Backup saved: ${filename}`);
  console.log('It includes account password hashes. Keep it private. Sessions are excluded.');
} finally { await db.close(); }
