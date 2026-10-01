import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import net from 'node:net';

// Optional QA tooling lives in .tools, not in the deployed application's dependencies.
const packageUrl = new URL('../.tools/qa-postgres/node_modules/embedded-postgres/dist/index.js', import.meta.url);
let EmbeddedPostgres;
try { ({ default: EmbeddedPostgres } = await import(packageUrl)); }
catch { throw new Error('Install the optional local PostgreSQL QA tool: npm install --prefix .tools/qa-postgres embedded-postgres@17.10.0-beta.17'); }
const root = await mkdtemp(path.join(tmpdir(), 'fabriq-postgres-simulation-'));
const port = await new Promise((resolve, reject) => {
  const probe = net.createServer(); probe.once('error', reject);
  probe.listen(0, '127.0.0.1', () => { const port = probe.address().port; probe.close(() => resolve(port)); });
});
const password = randomBytes(18).toString('base64url');
const messages = [];
const postgres = new EmbeddedPostgres({ databaseDir: path.join(root, 'postgres'), port, user: 'qa', password,
  persistent: true, postgresFlags: ['-h', '127.0.0.1'], onLog: (msg) => messages.push(String(msg)), onError: (msg) => messages.push(String(msg)) });
const project = fileURLToPath(new URL('../', import.meta.url));
const env = { ...process.env, TEST_DATABASE_URL: `postgresql://qa:${password}@127.0.0.1:${port}/fabriq_qa` };
async function run(command, args) {
  const child = spawn(command, args, { cwd: project, env, stdio: 'inherit' });
  const code = await new Promise((resolve, reject) => { child.once('error', reject); child.once('exit', resolve); });
  if (code !== 0) throw new Error(`${args.join(' ')} failed with exit code ${code}.`);
}
try {
  await postgres.initialise(); await postgres.start(); await postgres.createDatabase('fabriq_qa');
  console.log('Running the full API and browser simulation against disposable local PostgreSQL 17.');
  await run(process.execPath, ['--test', '--test-concurrency=1', '--test-timeout=60000', 'tests/api.test.js', 'tests/complete-api.test.js', 'tests/assignee.test.js', 'tests/production.test.js']);
  await run(process.execPath, ['node_modules/@playwright/test/cli.js', 'test']);
} catch (error) {
  console.error(error.message);
  if (!messages.some((msg) => msg.includes('ready to accept connections'))) console.error(messages.slice(-8).join('\n'));
  process.exitCode = 1;
} finally {
  await postgres.stop().catch((error) => console.error('QA server shutdown:', error.message));
  await rm(root, { recursive: true, force: true });
}
