import { PORT, APP_URL, DATABASE_URL } from './config.js';
import { initDb, closeDb } from './db.js';
import { initPush } from './push.js';
import { createApp } from './app.js';
import { startScheduler } from './scheduler.js';

await initDb();
await initPush();
const server = createApp().listen(PORT, () => {
  console.log(`Daydial is running at ${APP_URL}`);
  console.log(DATABASE_URL ? 'Database: Postgres' : 'Database: embedded Postgres in ./data');
});
startScheduler();

for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => {
  server.close(() => closeDb().finally(() => process.exit(0)));
  server.closeAllConnections();
});
