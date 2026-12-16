import { randomUUID } from 'node:crypto';
import http from 'node:http';
import https from 'node:https';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { now } from '../server/database.js';
import { bootstrapAdmin, hashPassword } from '../server/security.js';
import { createApp } from '../server/app.js';
import { openTestDatabase } from '../tests/helpers.js';

// The original browser tests were written when admins created every task, so this server keeps that on;
// port 3004 runs the real rule (the Super Admin only views) for the hand-over test.
const config = { production: false, appOrigin: 'http://127.0.0.1:3002', timezone: 'Asia/Kolkata', trustProxy: 0, localDbPath: 'memory://', superAdminTasks: true };
const db = await openTestDatabase(config);
await bootstrapAdmin(db, { name: 'Shashi', email: 'hr@example.com', password: 'Temporary test password 2026!' });
// Extra test accounts belong only to this isolated, in-memory browser-test server.
for (const [name, email, role, password] of [
  ['QA Admin', 'qa@example.com', 'admin', 'QA admin password 2026!'],
  ['QA Viewer', 'qa.viewer@example.com', 'viewer', 'QA viewer password 2026!'],
]) await db.prepare(`INSERT INTO users (id,name,email,password_hash,role,must_change_password,created_at,updated_at)
  VALUES (?,?,?,?,?,0,?,?)`).run(randomUUID(), name, email, await hashPassword(password), role, now(), now());
const app = await createApp(db, config);
const certificateFolder = await mkdtemp(path.join(tmpdir(), 'fabriq-browser-tls-'));
await promisify(execFile)('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', path.join(certificateFolder, 'key.pem'),
  '-out', path.join(certificateFolder, 'cert.pem'), '-days', '1', '-subj', '/CN=127.0.0.1']);
const secureApp = await createApp(db, { ...config, production: true, appOrigin: 'https://127.0.0.1:3003', trustProxy: 1 });
const secureServer = https.createServer({ key: await readFile(path.join(certificateFolder, 'key.pem')), cert: await readFile(path.join(certificateFolder, 'cert.pem')) }, secureApp);
secureServer.listen(3003, '127.0.0.1');
const server = app.listen(3002, '127.0.0.1');
// Emails the 3004 app "sends" stay in this outbox; port 3005 lets the browser tests read the latest one.
const mailOutbox = [];
const realServer = (await createApp(db, { ...config, appOrigin: 'http://127.0.0.1:3004', superAdminTasks: true, mailOutbox })).listen(3004, '127.0.0.1');
const outboxServer = http.createServer((req, res) => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(mailOutbox.at(-1) || null)); }).listen(3005, '127.0.0.1');
process.on('SIGTERM', async () => {
  await Promise.all([server, secureServer, realServer, outboxServer].map((item) => new Promise((resolve) => item.close(resolve))));
  await db.close(); await rm(certificateFolder, { recursive: true, force: true }); process.exit(0);
});
