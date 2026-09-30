import { readConfig } from './config.js';
import { openDatabase } from './database.js';
import { bootstrapAdmin } from './security.js';
import { createApp } from './app.js';

const config = readConfig();
const db = await openDatabase(config);
await bootstrapAdmin(db, config.admin);
const app = await createApp(db, config);
const server = app.listen(config.port, config.host, () => {
  console.log(`fabrIQ API listening at http://${config.host}:${config.port}`);
  console.log(`Application origin: ${config.appOrigin}`);
});
server.on('error', (error) => { console.error(error.message); db.close(); process.exit(1); });
function shutdown() {
  server.close(async () => { await db.close(); process.exit(0); });
  setTimeout(() => process.exit(1), 10000).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
