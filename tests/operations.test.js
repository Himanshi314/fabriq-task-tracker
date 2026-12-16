import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, rm, readFile, stat, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDatabase } from '../server/database.js';
import { bootstrapAdmin, verifyPassword } from '../server/security.js';

const execute = promisify(execFile);
const script = (name) => fileURLToPath(new URL(`../scripts/${name}.js`, import.meta.url));
const childEnv = { ...process.env, NODE_ENV: 'development', DATABASE_URL: '', POSTGRES_URL: '', DOTENV_CONFIG_QUIET: 'true' };

test('setup generates private credentials, preserves existing settings and rejects an invalid email', async () => {
  const folder = await mkdtemp(path.join(tmpdir(), 'fabriq-setup-qa-'));
  try {
    await assert.rejects(() => execute(process.execPath, [script('setup'), '--email=invalid-email'], { cwd: folder, env: childEnv }));
    await execute(process.execPath, [script('setup'), '--email=shashi@example.com'], { cwd: folder, env: childEnv });
    const settings = await readFile(path.join(folder, '.env'), 'utf8');
    const credentials = await readFile(path.join(folder, '.local-credentials.txt'), 'utf8');
    assert.match(settings, /ADMIN_EMAIL=shashi@example.com/);
    assert.match(credentials, /shashi@example.com/);
    const secret = settings.match(/ADMIN_PASSWORD=(.+)/)[1];
    assert.ok(secret.length >= 12); assert.ok(credentials.includes(secret));
    if (process.platform !== 'win32') for (const filename of ['.env', '.local-credentials.txt']) assert.equal((await stat(path.join(folder, filename))).mode & 0o777, 0o600);
    await execute(process.execPath, [script('setup'), '--email=another@example.com'], { cwd: folder, env: childEnv });
    assert.equal(await readFile(path.join(folder, '.env'), 'utf8'), settings);
    assert.equal(await readFile(path.join(folder, '.local-credentials.txt'), 'utf8'), credentials);
  } finally { await rm(folder, { recursive: true, force: true }); }
});

test('operator backup and password recovery work on an isolated persistent database', async () => {
  const folder = await mkdtemp(path.join(tmpdir(), 'fabriq-operator-qa-'));
  const databasePath = path.join(folder, 'postgres');
  const env = { ...childEnv, LOCAL_DB_PATH: databasePath, APP_ORIGIN: 'http://localhost:5173', SEED_TASKS: 'true' };
  let db;
  try {
    db = await openDatabase({ localDbPath: databasePath });
    await bootstrapAdmin(db, { name: 'Shashi', email: 'shashi@example.com', password: 'Operator initial password phrase 7!' });
    const user = await db.prepare('SELECT * FROM users').get();
    await db.prepare('INSERT INTO sessions (token_hash,user_id,csrf_token,expires_at) VALUES (?,?,?,?)').run('fake-session-hash', user.id, 'fake-csrf', '2099-01-01T00:00:00.000Z');
    await db.close(); db = undefined;
    const backup = await execute(process.execPath, [script('backup')], { cwd: folder, env });
    const filename = backup.stdout.match(/Backup saved: (.+)/)[1];
    assert.equal(await realpath(path.dirname(filename)), await realpath(path.join(folder, 'backups')));
    const snapshot = JSON.parse(await readFile(filename, 'utf8'));
    assert.equal(snapshot.formatVersion, 2); assert.equal(snapshot.schemaVersion, 16);
    for (const table of ['projects', 'project_leads', 'project_members', 'task_partners', 'task_dependencies', 'task_due_changes', 'daily_picks', 'audit_log']) assert.ok(Array.isArray(snapshot.data[table]), table); assert.equal(snapshot.data.tasks.length, 11);
    assert.equal(snapshot.data.users[0].email, 'shashi@example.com');
    assert.equal(snapshot.data.sessions, undefined); assert.equal(snapshot.data.rate_limits, undefined);
    if (process.platform !== 'win32') assert.equal((await stat(filename)).mode & 0o777, 0o600);
    await assert.rejects(() => execute(process.execPath, [script('reset-password')], { cwd: folder, env }));
    await assert.rejects(() => execute(process.execPath, [script('reset-password'), 'missing@example.com'], { cwd: folder, env }));
    const reset = await execute(process.execPath, [script('reset-password'), 'SHASHI@example.com'], { cwd: folder, env });
    const secret = reset.stdout.match(/Temporary password for shashi@example.com: (.+)/)[1];
    db = await openDatabase({ localDbPath: databasePath });
    const restored = await db.prepare('SELECT * FROM users WHERE id=?').get(user.id);
    assert.ok(await verifyPassword(secret, restored.password_hash)); assert.equal(restored.must_change_password, 1);
    assert.equal(Number((await db.prepare('SELECT count(*) AS count FROM sessions').get()).count), 0);
    assert.ok((await db.prepare('SELECT * FROM audit_log').all()).some((item) => item.action === 'reset password' && item.actor_name === 'System'));
    assert.equal(Number((await db.prepare('SELECT count(*) AS count FROM tasks').get()).count), 11);
  } finally { await db?.close(); await rm(folder, { recursive: true, force: true }); }
});
