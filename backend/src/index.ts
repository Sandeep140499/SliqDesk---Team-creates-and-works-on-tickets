import { createApp } from './app.js';
import { config } from './config.js';
import { Store } from './db.js';

const store = new Store(config.databaseUrl);

async function start() {
  await store.initialize();
  const server = createApp(store).listen(config.port, () => {
    console.log('PostgreSQL connected.');
    console.log(`SliqDesk API running at http://localhost:${config.port}`);
    console.log(`Swagger UI: http://localhost:${config.port}/api/docs/`);
  });

  function shutdown() {
    const deadline = setTimeout(() => server.closeAllConnections(), 2000);
    deadline.unref();
    server.close(() => {
      clearTimeout(deadline);
      store
        .close()
        .then(() => process.exit(0))
        .catch(() => process.exit(1));
    });
  }

  server.on('error', (error) => {
    console.error('HTTP server failed:', error.message);
    store.close().finally(() => process.exit(1));
  });
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
}

start().catch(async (error: unknown) => {
  console.error('Backend startup failed:', error instanceof Error ? error.message : error);
  await store.close();
  process.exitCode = 1;
});
