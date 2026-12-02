import { config } from './config.js';
import { Store } from './db.js';
import { seedDemoData } from './seed-data.js';

const store = new Store(config.databaseUrl);
try {
  await store.initialize();
  console.log('Database schema is ready.');
  if (process.env.SEED_DEMO !== 'false') {
    for (const result of await seedDemoData(store))
      console.log(`${result.name}: ${result.status}${result.reason ? ` — ${result.reason}` : ''}`);
  }
} catch (error) {
  console.error('Setup failed:', error instanceof Error ? error.message : 'Unknown error');
  process.exitCode = 1;
} finally {
  await store.close();
}
