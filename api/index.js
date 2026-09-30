import { readConfig } from '../server/config.js';
import { openDatabase } from '../server/database.js';
import { bootstrapAdmin } from '../server/security.js';
import { createApp } from '../server/app.js';

let initializing;
async function initialize() {
  const config = readConfig({ ...process.env, NODE_ENV: 'production', TRUST_PROXY: '1' });
  const db = await openDatabase(config);
  try {
    await bootstrapAdmin(db, config.admin);
    return await createApp(db, config);
  } catch (error) { await db.close(); throw error; }
}

export default async function handler(req, res) {
  try {
    initializing ||= initialize().catch((error) => { initializing = undefined; throw error; });
    const app = await initializing;
    return app(req, res);
  } catch (error) {
    console.error('Application initialization failed:', error.message);
    res.statusCode = 503;
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Cache-Control', 'no-store');
    res.end(JSON.stringify({ error: 'The tracker is temporarily unavailable. Please try again shortly.' }));
  }
}
