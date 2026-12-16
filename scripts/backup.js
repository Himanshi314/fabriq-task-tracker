import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { readConfig } from '../server/config.js';
import { openDatabase, transaction } from '../server/database.js';

const db = await openDatabase(readConfig());
try {
  // Every table, so new ones are never left out; sign-in sessions, rate counters and reset links are temporary and skipped.
  const skipped = new Set(['sessions', 'rate_limits', 'password_resets']);
  const backup = await transaction(db, async () => {
    await db.exec('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
    const tables = (await db.prepare("SELECT table_name FROM information_schema.tables WHERE table_schema = current_schema() AND table_type = 'BASE TABLE' ORDER BY table_name").all())
      .map((row) => row.table_name).filter((name) => /^[a-z_]+$/.test(name) && !skipped.has(name));
    const data = {};
    for (const table of tables) data[table] = await db.prepare(`SELECT * FROM "${table}"`).all();
    const schemaVersion = Math.max(0, ...data.schema_migrations.map((row) => Number(row.version)));
    return { formatVersion: 2, schemaVersion, createdAt: new Date().toISOString(), data };
  });
  const directory = path.resolve('backups');
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const filename = path.join(directory, `fabriq-${new Date().toISOString().replaceAll(':', '-')}.json`);
  writeFileSync(filename, JSON.stringify(backup, null, 2), { mode: 0o600 });
  console.log(`Backup saved: ${filename}`);
  console.log(Object.entries(backup.data).map(([table, rows]) => `${table} ${rows.length}`).join(', '));
  console.log('It includes account password hashes. Keep it private. Sessions are excluded.');
} finally { await db.close(); }
