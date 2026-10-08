import assert from 'node:assert/strict';
import { readFile, mkdtemp, cp, rm, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
let nodeBuilder, routing, utils;
try {
  [nodeBuilder, routing, utils] = await Promise.all([
    import('../.tools/qa-vercel/node_modules/@vercel/node/dist/index.js'),
    import('../.tools/qa-vercel/node_modules/@vercel/routing-utils/dist/index.js'),
    import('../.tools/qa-vercel/node_modules/@vercel/build-utils/dist/index.js'),
  ]);
} catch { throw new Error('Install optional QA tooling: npm install --prefix .tools/qa-vercel @vercel/node @vercel/routing-utils'); }
const config = JSON.parse(await readFile(path.join(root, 'vercel.json'), 'utf8'));
const transformed = routing.getTransformedRoutes(config);
assert.equal(transformed.error, null, JSON.stringify(transformed.error));
const rewrites = routing.convertRewrites(config.rewrites);
for (const endpoint of ['/api/health', '/api/auth/login', '/api/tasks/example', '/api/reports/pdf']) {
  assert.equal(rewrites.find((rule) => new RegExp(rule.src).test(endpoint)).dest.split('?')[0], '/api');
}
assert.equal(rewrites.find((rule) => new RegExp(rule.src).test('/client/route')).dest, '/index.html');
for (const asset of ['/assets/main.js', '/favicon.png', '/fabriq-logo.png', '/manifest.webmanifest', '/sw.js', '/icons/icon-512.png']) assert.ok(!rewrites.some((rule) => new RegExp(rule.src).test(asset)));
console.log('Vercel route validation passed for API endpoints, SPA routes, logo/assets and the installable app files.');

const workspace = await mkdtemp(path.join(tmpdir(), 'fabriq-vercel-build-'));
try {
  // Build in a clean folder with no environment files, accounts or working database.
  await cp(path.join(root, 'node_modules'), path.join(workspace, 'node_modules'), { recursive: true, verbatimSymlinks: true });
  const files = await utils.glob('{api/**,server/**,shared/**,src/**,public/**,index.html,package.json,package-lock.json,vite.config.js}', { cwd: root, dot: true });
  const result = await nodeBuilder.build({ files, entrypoint: 'api/index.js', workPath: workspace,
    config: { ...config.functions['api/index.js'], framework: 'vite', zeroConfig: true,
      projectSettings: { nodeVersion: '24.x', installCommand: '', buildCommand: 'npm run build' } },
    meta: { isDev: false }, considerBuildCommand: true });
  const output = result.output;
  assert.equal(output.type, 'Lambda'); assert.equal(output.runtime, 'nodejs24.x');
  for (const name of ['api/index.js', 'server/app.js', 'server/database.js', 'server/security.js', 'shared/constants.js']) {
    assert.ok(output.files[name], `The function bundle must include ${name}`);
  }
  assert.ok(!output.files['server/seed.json'], 'Reference data must not be included in the production function.');
  assert.ok(Object.keys(output.files).some((name) => name.includes('node_modules/pg/')));
  for (const name of Object.keys(output.files)) assert.ok(!/^(?:\.env|\.local-credentials|data\/|backups\/|tests\/|e2e\/|\.tools\/)/.test(name), `Private/test files must not be bundled: ${name}`);
  await mkdir(path.join(root, 'test-results'), { recursive: true });
  console.log(`Vercel Node 24 function build passed (${Object.keys(output.files).length} bundled files). No deployment was created.`);
} catch (error) { console.error(error.message); process.exitCode = 1; }
finally { await rm(workspace, { recursive: true, force: true }); }
